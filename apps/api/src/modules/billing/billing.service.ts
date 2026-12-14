import { Injectable, BadRequestException, NotFoundException, ServiceUnavailableException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma.service';
import { PaymentAdapter } from './payment.adapter';

/**
 * Supported webhook event types.
 * The handler ignores unknown types (returns 200 to stop provider retries).
 */
export type WebhookEventType =
  | 'checkout.completed'
  | 'payment.succeeded'
  | 'payment.failed'
  | 'subscription.created'
  | 'subscription.updated'
  | 'subscription.canceled'
  | 'subscription.expired'
  | 'refund.processed'
  | 'unknown';

/**
 * Normalized provider event extracted from the raw webhook payload.
 * Each provider adapter translates its proprietary format into this shape.
 */
export interface ProviderEvent {
  id: string;
  type: string;
  provider: string;
  /** Reference to the provider's subscription/checkout session (if applicable). */
  subscriptionRef?: string;
  /** Reference to the provider's charge/payment (if applicable). */
  paymentRef?: string;
  userId?: string;
  planId?: string;
  amountCents?: number;
  currency?: string;
  interval?: string;
  /** Period end timestamp in epoch milliseconds (if provided by provider). */
  currentPeriodEndMs?: number;
}

/**
 * Webhook event processing states.
 *   RECEIVED     — Event persisted with idempotency key, not yet processed.
 *   PROCESSING   — Signature verified, event is being processed in a transaction.
 *   PROCESSED    — Event fully processed, subscription/payment state updated.
 *   FAILED       — Processing failed (signature invalid, malformed, or error).
 *   RETRY_PENDING— Processing failed but is safe to retry (provider should resend).
 */
export type WebhookEventStatus = 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'FAILED' | 'RETRY_PENDING';

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(private readonly prisma: PrismaService, private readonly payments: PaymentAdapter) {}

  async getPlans(tenantId: string) {
    return this.prisma.plan.findMany({
      where: { tenantId, active: true },
      orderBy: { priceCents: 'asc' },
    });
  }

  async getSubscriptions(userId: string) {
    return this.prisma.subscription.findMany({
      where: { userId },
      include: { plan: true, invoices: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getCurrentSubscription(userId: string) {
    return this.prisma.subscription.findFirst({
      where: { userId, status: 'ACTIVE', currentPeriodEnd: { gt: new Date() }, plan: { active: true } },
      include: { plan: true },
    });
  }

  async checkout(userId: string, planId: string, tenantId: string) {
    const plan = await this.prisma.plan.findFirst({
      where: { id: planId, tenantId },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    if (!plan.active) throw new BadRequestException('Plan is not active');

    // Never activate a subscription or mark an invoice paid without a verified payment.
    return this.payments.createCheckout({ userId, planId, amountCents: plan.priceCents, currency: plan.currency });
  }

  async cancelSubscription(userId: string, subscriptionId: string) {
    const sub = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, userId },
    });
    if (!sub) throw new NotFoundException('Subscription not found');

    if (!sub.providerRef) throw new ServiceUnavailableException('Subscription cancellation requires an integrated payment provider');
    await this.payments.cancelSubscription(sub.providerRef);
    return this.prisma.subscription.update({
      where: { id: subscriptionId, userId },
      data: { status: 'CANCELED' },
    });
  }

  async getInvoices(userId: string) {
    return this.prisma.invoice.findMany({
      where: { subscription: { userId } },
      include: { payments: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async redeemCoupon(userId: string, code: string) {
    // Applying a coupon without applying it to checkout would report a discount
    // that was never granted. Keep this disabled until billing is integrated.
    void userId; void code;
    throw new ServiceUnavailableException('Coupon redemption requires an integrated payment provider');
  }

  // ═══════════════════════════════════════════════════════════════
  // WEBHOOK PROCESSING PIPELINE
  // ═══════════════════════════════════════════════════════════════

  /**
   * Handle a payment provider webhook.
   *
   * Pipeline:
   * 1. Parse raw body → extract provider event ID
   * 2. Persist event as RECEIVED (idempotency key = providerEventId)
   * 3. If already PROCESSED → return 200 immediately (idempotent)
   * 4. Verify signature via adapter
   * 5. Transition to PROCESSING
   * 6. Process event in a database transaction
   * 7. Transition to PROCESSED (only after commit)
   * 8. Return 200
   *
   * Security:
   *  - The raw body is passed to verifyWebhook for signature validation.
   *  - Signature verification is mandatory; unsigned webhooks are rejected.
   *  - Idempotency: WebhookEvent.providerEventId @unique prevents duplicate processing.
   *  - This endpoint is NOT behind JwtAuthGuard — the signature IS the authentication.
   */
  async handleWebhook(rawBody: Buffer, signature: string): Promise<{ received: boolean; status: string }> {
    // Step 1: Parse the raw body to extract the event ID
    let event: ProviderEvent;
    const rawPayload = rawBody.toString('utf8');
    try {
      const parsed = JSON.parse(rawPayload);
      event = this.normalizeEvent(parsed);
    } catch {
      // Can't parse — can't extract event ID for idempotency tracking.
      // Reject immediately; no point persisting an unidentifiable event.
      throw new BadRequestException('Malformed webhook body');
    }

    if (!event.id) {
      throw new BadRequestException('Missing event ID in webhook payload');
    }

    // Step 2: Idempotency — check if we've already seen this event
    const existing = await this.prisma.webhookEvent.findUnique({
      where: { providerEventId: event.id },
    }).catch(() => null);

    if (existing) {
      // Already seen this event — return based on its processing state
      if (existing.status === 'PROCESSED') {
        // Fully processed — idempotent success (200 to stop provider retries)
        return { received: true, status: 'PROCESSED' };
      }
      if (existing.status === 'PROCESSING') {
        // Currently being processed by another worker — tell provider to retry
        return { received: true, status: 'PROCESSING' };
      }
      // FAILED or RETRY_PENDING — fall through to reprocess
      this.logger.warn(`Reprocessing event ${event.id} (previous status: ${existing.status})`);
    }

    // Step 3: Persist the event as RECEIVED (or update from FAILED/RETRY_PENDING)
    const webhookEvent = await this.prisma.webhookEvent.upsert({
      where: { providerEventId: event.id },
      create: {
        providerEventId: event.id,
        provider: event.provider,
        eventType: event.type,
        status: 'RECEIVED',
        rawPayload,
        signature,
      },
      update: {
        status: 'RECEIVED',
        errorMessage: null,
        rawPayload,
        signature,
      },
    });

    // Step 4: Verify the webhook signature via the payment adapter.
    // When no real provider is configured, this throws ServiceUnavailable.
    let verified: boolean;
    try {
      verified = await this.payments.verifyWebhook(rawBody, signature);
    } catch (error) {
      // Signature verification threw (e.g., no provider configured → 503).
      // Mark the event as FAILED so we have an audit trail, then rethrow.
      await this.markFailed(webhookEvent.id, `Signature verification error: ${(error as Error).message}`);
      throw error;
    }

    if (!verified) {
      await this.markFailed(webhookEvent.id, 'Invalid webhook signature');
      throw new BadRequestException('Invalid webhook signature');
    }

    // Step 5: Transition to PROCESSING
    await this.prisma.webhookEvent.update({
      where: { id: webhookEvent.id },
      data: { status: 'PROCESSING' },
    });

    // Step 6: Process the event in a database transaction.
    // The transaction ensures subscription/payment state and the PROCESSED
    // marker are committed atomically — no partial state is visible.
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.processEvent(tx, event);

        // Step 7: Mark as PROCESSED inside the same transaction.
        // This guarantees the event is only marked PROCESSED after the
        // subscription/payment state change commits.
        await tx.webhookEvent.update({
          where: { id: webhookEvent.id },
          data: { status: 'PROCESSED', processedAt: new Date(), errorMessage: null },
        });
      });
    } catch (error) {
      // Processing failed — mark for retry and rethrow so the provider retries
      await this.markFailed(webhookEvent.id, `Processing error: ${(error as Error).message}`);
      throw error;
    }

    this.logger.log(`Webhook event ${event.id} processed successfully (${event.type})`);
    return { received: true, status: 'PROCESSED' };
  }

  /**
   * Mark a webhook event as FAILED with an error message.
   */
  private async markFailed(eventId: string, errorMessage: string): Promise<void> {
    try {
      await this.prisma.webhookEvent.update({
        where: { id: eventId },
        data: { status: 'FAILED', errorMessage },
      });
    } catch {
      // If we can't update the status, the event record still exists for audit.
      // The error is already being thrown to the caller.
    }
  }

  /**
   * Normalize a parsed webhook payload into a ProviderEvent.
   * This handles the common event shapes. A real provider adapter would
   * translate its proprietary format into this normalized shape.
   */
  private normalizeEvent(parsed: unknown): ProviderEvent {
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('Event is not an object');
    }
    const obj = parsed as Record<string, unknown>;
    const id = obj.id ?? obj.event_id ?? obj.evt_id;
    if (typeof id !== 'string') {
      throw new Error('Missing event ID');
    }
    const type = String(obj.type ?? obj.event_type ?? 'unknown');
    const provider = String(obj.provider ?? 'stripe');
    const data = (obj.data ?? obj.data_object ?? {}) as Record<string, unknown>;

    return {
      id,
      type,
      provider,
      subscriptionRef: typeof data.subscription_ref === 'string' ? data.subscription_ref : undefined,
      paymentRef: typeof data.payment_ref === 'string' ? data.payment_ref : undefined,
      userId: typeof data.user_id === 'string' ? data.user_id : undefined,
      planId: typeof data.plan_id === 'string' ? data.plan_id : undefined,
      amountCents: typeof data.amount_cents === 'number' ? data.amount_cents : undefined,
      currency: typeof data.currency === 'string' ? data.currency : undefined,
      interval: typeof data.interval === 'string' ? data.interval : undefined,
      currentPeriodEndMs: typeof data.current_period_end_ms === 'number' ? data.current_period_end_ms : undefined,
    };
  }

  /**
   * Process a verified provider event inside a database transaction.
   *
   * This is the core business logic that translates payment provider events
   * into subscription and payment state changes.
   *
   * IMPORTANT: This method runs inside a Prisma $transaction. All database
   * operations here are atomic — either everything commits or nothing does.
   */
  private async processEvent(tx: Prisma.TransactionClient, event: ProviderEvent): Promise<void> {
    const normalizedType = this.classifyEventType(event.type);

    switch (normalizedType) {
      case 'checkout.completed':
      case 'payment.succeeded':
        await this.handlePaymentSucceeded(tx, event);
        break;

      case 'payment.failed':
        await this.handlePaymentFailed(tx, event);
        break;

      case 'subscription.created':
      case 'subscription.updated':
        await this.handleSubscriptionUpdated(tx, event);
        break;

      case 'subscription.canceled':
        await this.handleSubscriptionCanceled(tx, event);
        break;

      case 'subscription.expired':
        await this.handleSubscriptionExpired(tx, event);
        break;

      case 'refund.processed':
        await this.handleRefundProcessed(tx, event);
        break;

      case 'unknown':
        // Unknown event type — log but don't fail (provider may send events
        // we don't care about). Return 200 to stop retries.
        this.logger.warn(`Unknown webhook event type: ${event.type} (event ${event.id})`);
        break;

      default:
        this.logger.warn(`Unhandled event type: ${normalizedType} (event ${event.id})`);
    }
  }

  /**
   * Classify a provider event type into our normalized category.
   * This handles variations in provider naming conventions.
   */
  private classifyEventType(type: string): WebhookEventType {
    const t = type.toLowerCase();
    if (t.includes('checkout') && t.includes('complet')) return 'checkout.completed';
    if (t.includes('payment') && (t.includes('succeed') || t.includes('success') || t.includes('paid'))) return 'payment.succeeded';
    if (t.includes('payment') && t.includes('fail')) return 'payment.failed';
    if (t.includes('subscription') && (t.includes('creat') || t.includes('updat'))) return 'subscription.updated';
    if (t.includes('subscription') && t.includes('cancel')) return 'subscription.canceled';
    if (t.includes('subscription') && t.includes('expir')) return 'subscription.expired';
    if (t.includes('refund')) return 'refund.processed';
    return 'unknown';
  }

  /**
   * Handle payment succeeded / checkout completed.
   *
   * This activates a subscription if:
   * 1. The user exists
   * 2. The plan exists and is active
   * 3. No duplicate subscription with the same providerRef exists
   *
   * The Payment.providerRef @unique constraint prevents duplicate payment records.
   * The Subscription.providerRef @unique constraint prevents duplicate subscriptions.
   */
  private async handlePaymentSucceeded(tx: Prisma.TransactionClient, event: ProviderEvent): Promise<void> {
    if (!event.userId || !event.planId) {
      this.logger.warn(`Payment succeeded event ${event.id} missing userId or planId`);
      return;
    }

    // Verify the user exists
    const user = await tx.appUser.findUnique({ where: { id: event.userId }, select: { id: true, tenantId: true } });
    if (!user) {
      throw new Error(`User not found: ${event.userId}`);
    }

    // Verify the plan exists and is active
    const plan = await tx.plan.findFirst({ where: { id: event.planId, tenantId: user.tenantId, active: true } });
    if (!plan) {
      throw new Error(`Plan not found or inactive: ${event.planId}`);
    }

    // Check for duplicate subscription (idempotency)
    if (event.subscriptionRef) {
      const existingSub = await tx.subscription.findUnique({ where: { providerRef: event.subscriptionRef } }).catch(() => null);
      if (existingSub) {
        // Subscription already exists — idempotent, don't duplicate
        this.logger.log(`Subscription ${event.subscriptionRef} already exists for event ${event.id}`);
        return;
      }
    }

    // Calculate period end
    const periodEnd = event.currentPeriodEndMs
      ? new Date(event.currentPeriodEndMs)
      : this.calculatePeriodEnd(plan.interval);

    // Create subscription
    const subscription = await tx.subscription.create({
      data: {
        userId: event.userId,
        planId: event.planId,
        status: 'ACTIVE',
        currentPeriodEnd: periodEnd,
        provider: event.provider,
        providerRef: event.subscriptionRef || event.paymentRef || event.id,
      },
    });

    // Create invoice and payment record
    const amountCents = event.amountCents ?? plan.priceCents;
    const currency = event.currency ?? plan.currency;

    const invoice = await tx.invoice.create({
      data: {
        subscriptionId: subscription.id,
        amountCents,
        currency,
        status: 'paid',
        providerRef: event.paymentRef || event.id,
      },
    });

    await tx.payment.create({
      data: {
        invoiceId: invoice.id,
        amountCents,
        currency,
        provider: event.provider,
        providerRef: event.id,
        status: 'succeeded',
      },
    });

    this.logger.log(`Payment succeeded: subscription ${subscription.id} activated for user ${event.userId}`);
  }

  /**
   * Handle payment failed.
   * Marks the subscription as PAST_DUE if it exists, or just records the event.
   */
  private async handlePaymentFailed(tx: Prisma.TransactionClient, event: ProviderEvent): Promise<void> {
    if (event.subscriptionRef) {
      const sub = await tx.subscription.findUnique({ where: { providerRef: event.subscriptionRef } }).catch(() => null);
      if (sub) {
        await tx.subscription.update({
          where: { id: sub.id },
          data: { status: 'PAST_DUE' },
        });
        this.logger.log(`Payment failed: subscription ${sub.id} marked PAST_DUE`);
        return;
      }
    }
    this.logger.warn(`Payment failed event ${event.id} — no matching subscription found`);
  }

  /**
   * Handle subscription updated (created or renewed).
   * Updates the subscription's period end if it exists, or creates it.
   */
  private async handleSubscriptionUpdated(tx: Prisma.TransactionClient, event: ProviderEvent): Promise<void> {
    if (!event.subscriptionRef) {
      this.logger.warn(`Subscription updated event ${event.id} missing subscriptionRef`);
      return;
    }

    const existing = await tx.subscription.findUnique({ where: { providerRef: event.subscriptionRef } }).catch(() => null);
    const periodEnd = event.currentPeriodEndMs
      ? new Date(event.currentPeriodEndMs)
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    if (existing) {
      // Renewal — update period end and re-activate
      await tx.subscription.update({
        where: { id: existing.id },
        data: { status: 'ACTIVE', currentPeriodEnd: periodEnd },
      });
      this.logger.log(`Subscription ${existing.id} renewed, period end ${periodEnd.toISOString()}`);
    } else if (event.userId && event.planId) {
      // New subscription created via provider
      const user = await tx.appUser.findUnique({ where: { id: event.userId }, select: { id: true, tenantId: true } });
      if (!user) throw new Error(`Cannot create subscription: user not found`);
      const plan = await tx.plan.findFirst({ where: { id: event.planId, tenantId: user.tenantId, active: true } });
      if (!plan) {
        throw new Error(`Cannot create subscription: plan not found`);
      }
      await tx.subscription.create({
        data: {
          userId: event.userId,
          planId: event.planId,
          status: 'ACTIVE',
          currentPeriodEnd: periodEnd,
          provider: event.provider,
          providerRef: event.subscriptionRef,
        },
      });
      this.logger.log(`Subscription created for user ${event.userId} via webhook`);
    }
  }

  /**
   * Handle subscription canceled.
   */
  private async handleSubscriptionCanceled(tx: Prisma.TransactionClient, event: ProviderEvent): Promise<void> {
    if (!event.subscriptionRef) {
      this.logger.warn(`Subscription canceled event ${event.id} missing subscriptionRef`);
      return;
    }
    const sub = await tx.subscription.findUnique({ where: { providerRef: event.subscriptionRef } }).catch(() => null);
    if (sub) {
      await tx.subscription.update({
        where: { id: sub.id },
        data: { status: 'CANCELED' },
      });
      this.logger.log(`Subscription ${sub.id} canceled via webhook`);
    } else {
      this.logger.warn(`Subscription canceled event ${event.id} — no matching subscription`);
    }
  }

  /**
   * Handle subscription expired.
   */
  private async handleSubscriptionExpired(tx: Prisma.TransactionClient, event: ProviderEvent): Promise<void> {
    if (!event.subscriptionRef) return;
    const sub = await tx.subscription.findUnique({ where: { providerRef: event.subscriptionRef } }).catch(() => null);
    if (sub) {
      await tx.subscription.update({
        where: { id: sub.id },
        data: { status: 'EXPIRED' },
      });
      this.logger.log(`Subscription ${sub.id} expired via webhook`);
    }
  }

  /**
   * Handle refund processed.
   * Creates a refund payment record linked to the original invoice.
   */
  private async handleRefundProcessed(tx: Prisma.TransactionClient, event: ProviderEvent): Promise<void> {
    if (!event.paymentRef) {
      this.logger.warn(`Refund event ${event.id} missing paymentRef`);
      return;
    }

    // Find the original payment
    const originalPayment = await tx.payment.findFirst({
      where: { providerRef: event.paymentRef },
      include: { invoice: true },
    }).catch(() => null);

    if (!originalPayment) {
      this.logger.warn(`Refund event ${event.id} — original payment not found`);
      return;
    }

    // Create refund payment record
    await tx.payment.create({
      data: {
        invoiceId: originalPayment.invoiceId,
        amountCents: -(event.amountCents ?? originalPayment.amountCents),
        currency: event.currency ?? originalPayment.currency,
        provider: event.provider,
        providerRef: event.id,
        status: 'refunded',
      },
    });

    this.logger.log(`Refund processed for payment ${event.paymentRef}, event ${event.id}`);
  }

  /**
   * Calculate the subscription period end based on the plan interval.
   */
  private calculatePeriodEnd(interval: string | undefined): Date {
    const now = Date.now();
    switch (interval?.toLowerCase()) {
      case 'year':
      case 'annual':
      case 'annually':
        return new Date(now + 365 * 24 * 60 * 60 * 1000);
      case 'week':
      case 'weekly':
        return new Date(now + 7 * 24 * 60 * 60 * 1000);
      case 'day':
      case 'daily':
        return new Date(now + 24 * 60 * 60 * 1000);
      case 'month':
      case 'monthly':
      default:
        return new Date(now + 30 * 24 * 60 * 60 * 1000);
    }
  }
}
