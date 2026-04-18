import { SignJWT, jwtVerify } from "jose";

export interface MiniAppClaims {
  user_id: number;
  role: "owner" | "user";
}

export class JwtService {
  private key: Uint8Array;
  constructor(secret: string, private ttlSec = 900) {
    this.key = new TextEncoder().encode(secret);
  }

  async sign(claims: MiniAppClaims): Promise<string> {
    return await new SignJWT(claims as unknown as Record<string, unknown>)
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSec}s`)
      .sign(this.key);
  }

  async verify(token: string): Promise<MiniAppClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key);
      return {
        user_id: payload.user_id as number,
        role: payload.role as "owner" | "user",
      };
    } catch {
      return null;
    }
  }
}
