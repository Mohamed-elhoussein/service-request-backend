import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from './auth';
import { Database } from './database';
import { CreateRequestDto } from './requests.dto';

interface Row {
  id: string; customer_id: string; provider_id: string | null;
  pickup_lat: number; pickup_lng: number; destination_lat: number; destination_lng: number;
  status: string; created_at: Date; updated_at: Date;
}

const toResponse = (r: Row) => ({
  id: r.id,
  customerId: r.customer_id,
  providerId: r.provider_id,
  pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
  destination: { lat: r.destination_lat, lng: r.destination_lng },
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

@Injectable()
export class RequestsService {
  constructor(private readonly db: Database) {}

  async create(customerId: string, { pickup, destination }: CreateRequestDto) {
    const [row] = await this.db.query<Row>(
      `INSERT INTO service_requests (customer_id, pickup_lat, pickup_lng, destination_lat, destination_lng)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [customerId, pickup.lat, pickup.lng, destination.lat, destination.lng],
    );
    return toResponse(row);
  }

  async list(user: AuthUser) {
    if (user.role === 'CUSTOMER') {
      const rows = await this.db.query<Row>(
        'SELECT * FROM service_requests WHERE customer_id = $1 ORDER BY created_at DESC', [user.id],
      );
      return rows.map(toResponse);
    }
    // Providers: their own assignments, plus pending requests while available.
    const rows = await this.db.query<Row>(
      `SELECT * FROM service_requests
       WHERE provider_id = $1
          OR (status = 'PENDING' AND EXISTS (SELECT 1 FROM users WHERE id = $1 AND is_available))
       ORDER BY created_at DESC`,
      [user.id],
    );
    // The customer's identity stays private until the provider is assigned.
    return rows.map((r) => ({
      ...toResponse(r),
      customerId: r.provider_id === user.id ? r.customer_id : undefined,
    }));
  }

  async accept(id: string, providerId: string) {
    try {
      return await this.db.transaction(async (tx) => {
        // Locks the provider row: serialises this provider's accepts and availability changes.
        const provider = await tx.query('SELECT is_available FROM users WHERE id = $1 FOR UPDATE', [providerId]);
        const current = await tx.query<Row>('SELECT * FROM service_requests WHERE id = $1', [id]);
        const existing = current.rows[0];
        if (!existing) throw new NotFoundException('Request not found');
        // Idempotent: a retry by the assigned provider returns the same assignment.
        if (existing.status === 'ACCEPTED' && existing.provider_id === providerId) return toResponse(existing);
        if (!provider.rows[0]?.is_available) throw new ForbiddenException('Provider is unavailable');

        // Only one concurrent transaction can move the row out of PENDING.
        const updated = await tx.query<Row>(
          `UPDATE service_requests SET status = 'ACCEPTED', provider_id = $2, updated_at = now()
           WHERE id = $1 AND status = 'PENDING' RETURNING *`,
          [id, providerId],
        );
        if (!updated.rows[0]) throw new ConflictException('Request is no longer pending');
        return toResponse(updated.rows[0]);
      });
    } catch (error) {
      const e = error as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'one_active_request_per_provider') {
        throw new ConflictException('Provider already has an active request');
      }
      throw error;
    }
  }

  async complete(id: string, providerId: string) {
    const [row] = await this.db.query<Row>(
      `UPDATE service_requests SET status = 'COMPLETED', updated_at = now()
       WHERE id = $1 AND provider_id = $2 AND status = 'ACCEPTED' RETURNING *`,
      [id, providerId],
    );
    if (row) return toResponse(row);
    const found = await this.find(id);
    // 404 for other people's requests, so their existence is not revealed.
    if (!found || (found.provider_id !== providerId && found.status !== 'PENDING')) {
      throw new NotFoundException('Request not found');
    }
    throw new ConflictException(`Cannot complete a ${found.status} request`);
  }

  async cancel(id: string, customerId: string) {
    const [row] = await this.db.query<Row>(
      `UPDATE service_requests SET status = 'CANCELLED', updated_at = now()
       WHERE id = $1 AND customer_id = $2 AND status = 'PENDING' RETURNING *`,
      [id, customerId],
    );
    if (row) return toResponse(row);
    const found = await this.find(id);
    if (!found || found.customer_id !== customerId) throw new NotFoundException('Request not found');
    throw new ConflictException(`Cannot cancel a ${found.status} request`);
  }

  private async find(id: string): Promise<Row | undefined> {
    return (await this.db.query<Row>('SELECT * FROM service_requests WHERE id = $1', [id]))[0];
  }
}
