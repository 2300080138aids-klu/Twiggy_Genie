import type { Order, OrderStatus } from './types';

/**
 * Status is derived from timestamps so no background worker is needed.
 * Milestones are offsets in minutes from placed_at, clamped to the quoted ETA.
 */
export function milestoneOffsets(etaMinutes: number) {
  const accepted = 2;
  const preparing = Math.max(accepted + 2, Math.min(7, Math.floor(etaMinutes * 0.35)));
  const outForDelivery = Math.max(preparing + 2, Math.min(etaMinutes - 2, Math.floor(etaMinutes * 0.7)));
  const delivered = Math.max(outForDelivery + 2, etaMinutes);
  return { accepted, preparing, outForDelivery, delivered };
}

export function deriveOrderStatus(order: Order, now = Date.now()): OrderStatus {
  if (order.cancelledAt !== null) return 'CANCELLED';
  const elapsedMinutes = (now - order.placedAt) / 60_000;
  const m = milestoneOffsets(order.etaMinutes);
  if (elapsedMinutes >= m.delivered) return 'DELIVERED';
  if (elapsedMinutes >= m.outForDelivery) return 'OUT_FOR_DELIVERY';
  if (elapsedMinutes >= m.preparing) return 'PREPARING';
  if (elapsedMinutes >= m.accepted) return 'ACCEPTED';
  return 'PLACED';
}

export function orderTimeline(order: Order, now = Date.now()) {
  const m = milestoneOffsets(order.etaMinutes);
  const at = (offset: number) => order.placedAt + offset * 60_000;
  const current = deriveOrderStatus(order, now);
  const statuses: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
  const currentIndex = current === 'CANCELLED' ? -1 : statuses.indexOf(current);

  return statuses.map((status, index) => ({
    status,
    at: at([0, m.accepted, m.preparing, m.outForDelivery, m.delivered][index]!),
    done: current !== 'CANCELLED' && index <= currentIndex,
  }));
}

export function canCancel(order: Order, now = Date.now()): boolean {
  const status = deriveOrderStatus(order, now);
  return status === 'PLACED' || status === 'ACCEPTED';
}
