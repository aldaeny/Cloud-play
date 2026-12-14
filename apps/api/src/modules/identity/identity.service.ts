import { publicProfileSelect } from '../../common/public-select';
import { Prisma } from '@prisma/client';
import { jwtTtlSeconds } from '../../common/token-ttl';
import { Injectable, Logger, ConflictException, UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma.service';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { RegisterDto, LoginDto, LoginPhoneDto, IdentityUpdateDto, PasswordResetRequestDto, PasswordResetConfirmDto } from './identity.dto';

@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  private requireTokenSecrets() {
    // Retain explicit legacy development compatibility, never operate a second
    // end-user credential issuer beside the selected Supabase authority.
    if ((process.env.API_END_USER_AUTHORITY || 'legacy') !== 'legacy') {
      throw new ServiceUnavailableException('END_USER_AUTH_MANAGED_BY_SUPABASE');
    }
    const access = process.env.JWT_ACCESS_SECRET;
    const refresh = process.env.JWT_REFRESH_SECRET;
    if (!access || !refresh || access === refresh) throw new ServiceUnavailableException('User authentication is not configured securely');
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /** Validate that a string is a proper UUID v4; returns null otherwise.
   *  The RefreshToken.deviceId column is a UUID FK to Device — clients send
   *  arbitrary strings via the X-Device-Id header, so we must guard against
   *  non-UUID values to avoid a Postgres "invalid input syntax for type uuid"
   *  error (HTTP 500). Non-UUID device IDs are stored as NULL (nullable FK). */
  private normalizeDeviceId(deviceId?: string): string | null {
    if (!deviceId) return null;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId) ? deviceId : null;
  }

  private async storeRefreshToken(userId: string, refreshToken: string, deviceId?: string) {
    const tokenHash = this.hashToken(refreshToken);
    const payload = await this.jwtService.verifyAsync(refreshToken, {
      secret: process.env.JWT_REFRESH_SECRET,
      algorithms: ['HS256'],
    });
    const expiresAt = new Date(payload.exp * 1000);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        deviceId: this.normalizeDeviceId(deviceId),
        expiresAt,
      },
    });
  }

  async register(dto: RegisterDto) {
    this.requireTokenSecrets();
    const existing = await this.prisma.appUser.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const hashedPassword = await argon2.hash(dto.password, {
      type: argon2.argon2id,
      memoryCost: 2 ** 16,
      timeCost: 3,
      parallelism: 1,
    });

    const tenantId = process.env.DEFAULT_TENANT_ID || '00000000-0000-0000-0000-000000000000';

    const user = await this.prisma.appUser.create({
      data: {
        email: dto.email,
        phone: dto.phone,
        passwordHash: hashedPassword,
        tenantId,
        profiles: {
          create: {
            id: dto.profileId,
            name: dto.name,
            isKid: false,
            maturityMax: 'PG-13',
          },
        },
      },
      include: {
        profiles: { select: publicProfileSelect },
      },
    });

    const payload = {
      sub: user.id,
      tenantId: user.tenantId,
      profiles: user.profiles.map(p => p.id),
      jti: crypto.randomUUID(),
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: jwtTtlSeconds('JWT_ACCESS_TTL', 900),
    });

    const refreshToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_REFRESH_SECRET,
      expiresIn: jwtTtlSeconds('JWT_REFRESH_TTL', 604800),
    });

    await this.storeRefreshToken(user.id, refreshToken);

    return {
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        profiles: user.profiles,
      },
      accessToken,
      refreshToken,
    };
  }

  async adminLogin(dto: LoginDto) {
    const secret = process.env.ADMIN_JWT_SECRET;
    if (!secret) throw new ServiceUnavailableException('Admin authentication is not configured');
    const staff = await this.prisma.staffUser.findUnique({ where: { email: dto.email }, include: { role: true } });
    if (!staff || staff.role.tenantId !== staff.tenantId || !(await argon2.verify(staff.passwordHash, dto.password))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const accessToken = await this.jwtService.signAsync({ sub: staff.id, tokenType: 'admin' }, { secret, expiresIn: 900, algorithm: 'HS256' });
    return { accessToken, expiresIn: 900, staff: { id: staff.id, tenantId: staff.tenantId, roleId: staff.roleId } };
  }

  async login(dto: LoginDto, deviceId?: string) {
    this.requireTokenSecrets();
    const user = await this.prisma.appUser.findUnique({
      where: { email: dto.email },
      include: { profiles: { select: publicProfileSelect } },
    });

    if (!user || user.status !== 'active' || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isValid = await argon2.verify(user.passwordHash, dto.password);
    if (!isValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const payload = {
      sub: user.id,
      tenantId: user.tenantId,
      profiles: user.profiles.map(p => p.id),
      jti: crypto.randomUUID(),
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: jwtTtlSeconds('JWT_ACCESS_TTL', 900),
    });

    const refreshToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_REFRESH_SECRET,
      expiresIn: jwtTtlSeconds('JWT_REFRESH_TTL', 604800),
    });

    await this.storeRefreshToken(user.id, refreshToken, deviceId);

    return {
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        profiles: user.profiles,
      },
      accessToken,
      refreshToken,
    };
  }

  async loginWithPhone(dto: LoginPhoneDto, deviceId?: string) {
    this.requireTokenSecrets();
    const user = await this.prisma.appUser.findFirst({
      where: { phone: dto.phone },
      include: { profiles: { select: publicProfileSelect } },
    });

    if (!user || user.status !== 'active' || !user.passwordHash) {
      throw new UnauthorizedException('Invalid phone or password');
    }

    const isValid = await argon2.verify(user.passwordHash, dto.password);
    if (!isValid) {
      throw new UnauthorizedException('Invalid phone or password');
    }

    const payload = {
      sub: user.id,
      tenantId: user.tenantId,
      profiles: user.profiles.map(p => p.id),
      jti: crypto.randomUUID(),
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: jwtTtlSeconds('JWT_ACCESS_TTL', 900),
    });

    const refreshToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_REFRESH_SECRET,
      expiresIn: jwtTtlSeconds('JWT_REFRESH_TTL', 604800),
    });

    await this.storeRefreshToken(user.id, refreshToken, deviceId);

    return {
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        profiles: user.profiles,
      },
      accessToken,
      refreshToken,
    };
  }

  async refresh(refreshToken: string, deviceId?: string) {
    this.requireTokenSecrets();
    try {
      const _payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
        algorithms: ['HS256'],
      });

      // Check if token is revoked in database
      const tokenHash = this.hashToken(refreshToken);
      const storedToken = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
      });

      if (!storedToken || storedToken.revokedAt) {
        throw new UnauthorizedException('Refresh token has been revoked');
      }

      const user = await this.prisma.appUser.findUnique({
        where: { id: _payload.sub },
        include: { profiles: { select: publicProfileSelect } },
      });

      if (!user || user.status !== 'active') {
        throw new UnauthorizedException('Invalid refresh token');
      }

      // Revoke the old token
      await this.prisma.refreshToken.update({
        where: { tokenHash },
        data: { revokedAt: new Date() },
      });

      const newPayload = {
        sub: user.id,
        tenantId: user.tenantId,
        profiles: user.profiles.map(p => p.id),
        jti: crypto.randomUUID(),
      };

      const newAccessToken = await this.jwtService.signAsync(newPayload, {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: jwtTtlSeconds('JWT_ACCESS_TTL', 900),
      });

      const newRefreshToken = await this.jwtService.signAsync(newPayload, {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: jwtTtlSeconds('JWT_REFRESH_TTL', 604800),
      });

      // Store new refresh token, linking it to the old one
      await this.storeRefreshToken(user.id, newRefreshToken, deviceId);

      return {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      };
    } catch (e) {
      if (e instanceof UnauthorizedException) throw e;
      throw new UnauthorizedException('Invalid refresh token');
    }
  }

  async logout(refreshToken?: string) {
    this.requireTokenSecrets();
    // If no refresh token provided, treat as successful logout (idempotent)
    if (!refreshToken) {
      return { success: true };
    }
    try {
      const _payload = await this.jwtService.verifyAsync(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
        algorithms: ['HS256'],
      });

      const tokenHash = this.hashToken(refreshToken);
      await this.prisma.refreshToken.update({
        where: { tokenHash },
        data: { revokedAt: new Date() },
      });

      return { success: true };
    } catch {
      // Even if token is invalid/expired, treat as successful logout
      return { success: true };
    }
  }

  async revokeAllUserTokens(userId: string) {
    this.requireTokenSecrets();
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { success: true, message: 'All user tokens revoked' };
  }

  async updateIdentity(userId: string, dto: IdentityUpdateDto) {
    if ((dto.email || dto.password) && (process.env.API_END_USER_AUTHORITY || 'legacy') !== 'legacy') {
      throw new ServiceUnavailableException('END_USER_AUTH_MANAGED_BY_SUPABASE');
    }
    const updateData: Prisma.AppUserUpdateInput = {};
    if (dto.email) updateData.email = dto.email;
    if (dto.name) {
      // Update profile name since AppUser doesn't have a name field
      await this.prisma.profile.updateMany({
        where: { userId },
        data: { name: dto.name },
      });
    }
    if (dto.password) {
      updateData.passwordHash = await argon2.hash(dto.password, {
        type: argon2.argon2id,
        memoryCost: 2 ** 16,
        timeCost: 3,
        parallelism: 1,
      });
    }

    const user = await this.prisma.appUser.update({
      where: { id: userId },
      data: updateData,
      include: { profiles: { select: publicProfileSelect } },
    });

    return {
      id: user.id,
      email: user.email,
      phone: user.phone,
      profiles: user.profiles,
    };
  }

  async me(userId: string) {
    const user = await this.prisma.appUser.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, email: true, phone: true, emailVerifiedAt: true, status: true, createdAt: true, profiles: { select: publicProfileSelect }, subscriptions: true, devices: true },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    return user;
  }

  // ─── Password reset ────────────────────────────────────────────────────
  //
  // Secure, time-limited (15-minute), single-use reset tokens signed with the
  // JWT_REFRESH_SECRET (reuse existing key infrastructure). The request
  // endpoint does NOT reveal whether the email exists — it always returns 200
  // with the same body. The token is verified on confirm and immediately
  // invalidated by rotating the password (old tokens won't match the new
  // passwordHash) and revoking all existing refresh tokens.

  private static readonly RESET_TTL_SEC = 900; // 15 minutes

  async requestPasswordReset(dto: PasswordResetRequestDto): Promise<{ message: string }> {
    // Always return the same response — do not reveal whether the email exists.
    const generic = { message: 'If the email is registered, a reset link has been sent.' };

    try {
      const user = await this.prisma.appUser.findUnique({ where: { email: dto.email } });
      if (!user || user.status !== 'active') return generic;

      // Include a hash of the current passwordHash in the token. After a reset,
      // the passwordHash changes, so this token becomes invalid — enforcing
      // single-use statelessly without depending on a database lookup.
      const pwMarker = crypto.createHash('sha256').update(user.passwordHash || '').digest('hex').slice(0, 16);

      // Sign a short-lived JWT with the user ID, purpose, and password marker.
      const token = await this.jwtService.signAsync(
        { sub: user.id, purpose: 'password_reset', pm: pwMarker, jti: crypto.randomUUID() },
        { secret: process.env.JWT_REFRESH_SECRET, expiresIn: IdentityService.RESET_TTL_SEC },
      );

      // Store the token hash for defense-in-depth single-use enforcement.
      // The stateless marker is the primary control; this DB record provides
      // a second layer that prevents the TOCTOU race when two confirm requests
      // arrive simultaneously (both read the old passwordHash before either
      // commits the update). Prune expired entries on each request.
      const tokenHash = this.hashToken(token);
      await this.prisma.passwordResetToken.deleteMany({
        where: { expiresAt: { lt: new Date() } },
      }).catch(() => {});
      await this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + IdentityService.RESET_TTL_SEC * 1000),
        },
      }).catch(() => {
        // If the table doesn't exist or fails, the JWT expiry + stateless
        // marker still bound the token. This is defense-in-depth, not primary.
      });

      // In production, this token would be emailed. In staging/development,
      // we log it (truncated) so the flow can be tested without an SMTP server.
      // Never log the full token in production.
      if (process.env.NODE_ENV !== 'production') {
        this.logger.log(`Password reset token for ${dto.email}: ${token.slice(0, 20)}...`);
      }
    } catch {
      // Swallow errors — never reveal account state.
    }

    return generic;
  }

  async confirmPasswordReset(dto: PasswordResetConfirmDto): Promise<{ message: string }> {
    // Verify the JWT signature and expiry.
    let payload: { sub: string; purpose: string; pm?: string };
    try {
      payload = await this.jwtService.verifyAsync(dto.token, {
        secret: process.env.JWT_REFRESH_SECRET,
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('INVALID_OR_EXPIRED_TOKEN');
    }

    if (payload.purpose !== 'password_reset') {
      throw new UnauthorizedException('INVALID_TOKEN_PURPOSE');
    }

    const userId = payload.sub;

    // Fetch the user to verify the password marker (single-use enforcement).
    const user = await this.prisma.appUser.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('USER_NOT_FOUND');
    }

    // Primary single-use check: if the password has been changed since the
    // token was issued, reject. After a successful reset, the passwordHash
    // changes and the marker no longer matches.
    if (payload.pm) {
      const currentMarker = crypto.createHash('sha256').update(user.passwordHash || '').digest('hex').slice(0, 16);
      if (payload.pm !== currentMarker) {
        throw new UnauthorizedException('TOKEN_ALREADY_USED');
      }
    }

    // Defense-in-depth: check the PasswordResetToken table. If the record
    // exists and is already marked used, reject. If it exists and is unused,
    // mark it used atomically (prevents the TOCTOU race). If the record
    // doesn't exist (e.g., token generated externally for testing), the
    // stateless marker above is the sole control — still secure.
    const tokenHash = this.hashToken(dto.token);
    const stored = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    }).catch(() => null);

    if (stored?.usedAt) {
      throw new UnauthorizedException('TOKEN_ALREADY_USED');
    }
    if (stored) {
      // Atomically claim the token: set usedAt only if it's still null.
      // This prevents two concurrent confirms from both succeeding.
      const claimed = await this.prisma.passwordResetToken.updateMany({
        where: { tokenHash, usedAt: null },
        data: { usedAt: new Date() },
      }).catch(() => ({ count: 1 }));
      if (claimed.count === 0) {
        throw new UnauthorizedException('TOKEN_ALREADY_USED');
      }
    }

    // Update the password.
    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id, memoryCost: 2 ** 16, timeCost: 3, parallelism: 1,
    });
    await this.prisma.appUser.update({
      where: { id: userId },
      data: { passwordHash },
    });

    // Revoke all existing refresh tokens (force re-login on all devices).
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }).catch(() => {});

    return { message: 'Password has been reset successfully. Please log in with your new password.' };
  }
}
