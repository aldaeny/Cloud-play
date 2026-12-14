import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  BadRequestException,
  Req,
  Headers,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { BillingService } from './billing.service';
import { PrismaService } from '../../prisma.service';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { CurrentUser, type UserRequest } from '../../common/permissions.decorator';

@Controller('billing')
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly prisma: PrismaService,
  ) {}

  /** Payment provider webhook — NOT behind JwtAuthGuard (external callback). */
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('stripe-signature') stripeSig: string,
    @Headers('x-signature') xSig: string,
  ) {
    // Accept signature from either stripe-signature (Stripe) or x-signature
    // (generic provider) header. This allows multi-provider support without
    // hardcoding a single provider's header name.
    const signature = stripeSig || xSig;
    if (!signature) throw new BadRequestException('Missing signature header');
    // Use the preserved raw body for signature verification. This is critical:
    // the signature is computed over the exact bytes the provider sent, not a
    // re-serialized JSON representation. Without the raw body, HMAC
    // verification would fail even with a valid signature.
    const rawBody = req.rawBody
      ?? (Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body)));
    return this.billingService.handleWebhook(rawBody, signature);
  }

  @Get('plans')
  @UseGuards(JwtAuthGuard)
  async getPlans(@CurrentUser() user: UserRequest) {
    return this.billingService.getPlans(user.tenantId);
  }

  @Get('subscriptions')
  @UseGuards(JwtAuthGuard)
  async getSubscriptions(@CurrentUser() user: UserRequest) {
    return this.billingService.getSubscriptions(user.id);
  }

  @Get('subscription/current')
  @UseGuards(JwtAuthGuard)
  async getCurrent(@CurrentUser() user: UserRequest) {
    return this.billingService.getCurrentSubscription(user.id);
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  async checkout(
    @CurrentUser() user: UserRequest,
    @Body('plan_id') planId: string,
  ) {
    if (!planId) throw new BadRequestException('plan_id is required');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(planId)) {
      throw new BadRequestException('plan_id must be a valid UUID');
    }
    return this.billingService.checkout(user.id, planId, user.tenantId);
  }

  @Post('subscription/:id/cancel')
  @UseGuards(JwtAuthGuard)
  async cancel(
    @CurrentUser() user: UserRequest,
    @Param('id') id: string,
  ) {
    return this.billingService.cancelSubscription(user.id, id);
  }

  @Get('invoices')
  @UseGuards(JwtAuthGuard)
  async getInvoices(@CurrentUser() user: UserRequest) {
    return this.billingService.getInvoices(user.id);
  }

  @Post('coupons/redeem')
  @UseGuards(JwtAuthGuard)
  async redeemCoupon(
    @CurrentUser() user: UserRequest,
    @Body('code') code: string,
  ) {
    if (!code) throw new BadRequestException('code is required');
    return this.billingService.redeemCoupon(user.id, code);
  }
}
