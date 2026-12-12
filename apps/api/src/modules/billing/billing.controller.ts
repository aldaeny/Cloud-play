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
    @Req() req: Request,
    @Headers('stripe-signature') signature: string,
  ) {
    if (!signature) throw new BadRequestException('Missing signature header');
    // The raw body is needed for webhook signature verification.
    // Express raw body is available via req.body when configured with
    // verify webhook middleware, or as a Buffer when raw() is used.
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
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
