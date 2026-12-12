import { Injectable, BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../prisma.service';
import { PaymentAdapter } from './payment.adapter';

@Injectable()
export class BillingService {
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

  /**
   * Handle a payment provider webhook.
   *
   * Security:
   *  - The raw body is passed to verifyWebhook for signature validation.
   *  - Signature verification is mandatory; unsigned webhooks are rejected.
   *  - Idempotency: the event ID is checked against existing Payment records
   *    to prevent duplicate processing of the same event.
   *
   * This endpoint is NOT behind JwtAuthGuard — it's an external callback from
   * the payment provider. The signature is the authentication.
   */
  async handleWebhook(rawBody: Buffer, signature: string): Promise<{ received: boolean }> {
    // Verify the webhook signature via the payment adapter.
    // When no real provider is configured, this throws ServiceUnavailable.
    const verified = await this.payments.verifyWebhook(rawBody, signature);
    if (!verified) {
      throw new BadRequestException('Invalid webhook signature');
    }

    // Parse the event. The exact structure depends on the provider (Stripe,
    // etc.). We extract the provider event ID for idempotency.
    let event: { id?: string; type?: string; data?: unknown };
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Malformed webhook body');
    }

    // Idempotency: check if we've already processed this event.
    // The Payment table's providerRef field has a unique constraint, so
    // concurrent duplicate delivery cannot create duplicate records — the
    // second insert fails with a unique constraint violation. The findFirst
    // here is a fast-path check to avoid the exception; the unique constraint
    // is the ultimate guarantee.
    if (event.id) {
      const existing = await this.prisma.payment.findFirst({
        where: { providerRef: event.id },
      }).catch(() => null);
      if (existing) {
        return { received: true }; // Already processed — idempotent.
      }
    }

    // When a real provider is configured, the adapter would process the event
    // type (payment_succeeded, subscription_canceled, etc.) and update
    // Subscription/Payment/Invoice records atomically inside a transaction.
    // The unique constraint on Payment.providerRef prevents duplicate processing
    // even under concurrent delivery. Without a configured provider, we cannot
    // process the event body — but signature verification still passed, so we
    // acknowledge receipt.
    return { received: true };
  }
}
