import type { OrderStatus } from '@coffee/shared';

export interface OrderRealtimeEvent {
  type: 'order.created' | 'order.updated';
  orderId: string;
  orderNumber: string;
  customerId: string;
  merchantId?: string;
  pickupLocationId?: string | null;
  status: OrderStatus;
  updatedAt: string;
}

export interface BranchAvailabilityEvent {
  type: 'availability.updated';
  merchantId: string;
  branchId: string;
  version: number;
  reason: string;
  updatedAt: string;
}

type OrderEventListener = (event: OrderRealtimeEvent) => void;
type BranchAvailabilityListener = (event: BranchAvailabilityEvent) => void;

export interface StaffRealtimeScope {
  merchantId: string;
  allowedBranchIds: string[] | null;
}

interface StaffSubscriptionEntry {
  scope: StaffRealtimeScope | null;
  listener: OrderEventListener;
}

export class OrderRealtimeHub {
  private readonly customerListeners = new Map<
    string,
    Set<{ merchantId?: string; listener: OrderEventListener }>
  >();
  private readonly staffListeners = new Set<StaffSubscriptionEntry>();
  private readonly branchAvailabilityListeners = new Map<string, Set<BranchAvailabilityListener>>();
  private readonly branchAvailabilityVersions = new Map<string, number>();

  subscribeCustomer(
    customerId: string,
    listenerOrMerchantId: OrderEventListener | string,
    maybeListener?: OrderEventListener
  ): () => void {
    const merchantId = typeof listenerOrMerchantId === 'string' ? listenerOrMerchantId : undefined;
    const listener =
      typeof listenerOrMerchantId === 'function' ? listenerOrMerchantId : maybeListener!;
    const entry = { merchantId, listener };

    let listeners = this.customerListeners.get(customerId);
    if (!listeners) {
      listeners = new Set();
      this.customerListeners.set(customerId, listeners);
    }
    listeners.add(entry);

    return () => {
      const current = this.customerListeners.get(customerId);
      if (!current) return;
      current.delete(entry);
      if (current.size === 0) {
        this.customerListeners.delete(customerId);
      }
    };
  }

  subscribeStaff(
    scopeOrListener: StaffRealtimeScope | OrderEventListener,
    maybeListener?: OrderEventListener
  ): () => void {
    const entry: StaffSubscriptionEntry =
      typeof scopeOrListener === 'function'
        ? { scope: null, listener: scopeOrListener }
        : { scope: scopeOrListener, listener: maybeListener! };

    this.staffListeners.add(entry);
    return () => {
      this.staffListeners.delete(entry);
    };
  }

  publishOrderEvent(event: OrderRealtimeEvent): void {
    const customerSubs = this.customerListeners.get(event.customerId);
    if (customerSubs) {
      for (const sub of customerSubs) {
        if (sub.merchantId && event.merchantId && sub.merchantId !== event.merchantId) {
          continue;
        }
        try {
          sub.listener(event);
        } catch {
          // Ignore broken subscriber callbacks; stream cleanup handles closed sockets.
        }
      }
    }

    for (const entry of this.staffListeners) {
      if (entry.scope) {
        if (event.merchantId && entry.scope.merchantId !== event.merchantId) {
          continue;
        }
        if (entry.scope.allowedBranchIds !== null) {
          if (
            !event.pickupLocationId ||
            !entry.scope.allowedBranchIds.includes(event.pickupLocationId)
          ) {
            continue;
          }
        }
      }
      try {
        entry.listener(event);
      } catch {
        // Ignore broken subscriber callbacks; stream cleanup handles closed sockets.
      }
    }
  }

  subscribeBranchAvailability(
    merchantId: string,
    branchId: string,
    listener: BranchAvailabilityListener
  ): () => void {
    const key = `${merchantId}:${branchId}`;
    let listeners = this.branchAvailabilityListeners.get(key);
    if (!listeners) {
      listeners = new Set();
      this.branchAvailabilityListeners.set(key, listeners);
    }
    listeners.add(listener);

    return () => {
      const current = this.branchAvailabilityListeners.get(key);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.branchAvailabilityListeners.delete(key);
      }
    };
  }

  getBranchAvailabilityVersion(merchantId: string, branchId: string): number {
    return this.branchAvailabilityVersions.get(`${merchantId}:${branchId}`) ?? 0;
  }

  publishBranchAvailability(params: {
    merchantId: string;
    branchId: string;
    reason: string;
    updatedAt?: string;
  }): BranchAvailabilityEvent {
    const key = `${params.merchantId}:${params.branchId}`;
    const nextVersion = (this.branchAvailabilityVersions.get(key) ?? 0) + 1;
    this.branchAvailabilityVersions.set(key, nextVersion);
    const event: BranchAvailabilityEvent = {
      type: 'availability.updated',
      merchantId: params.merchantId,
      branchId: params.branchId,
      version: nextVersion,
      reason: params.reason,
      updatedAt: params.updatedAt ?? new Date().toISOString()
    };

    const listeners = this.branchAvailabilityListeners.get(key);
    if (listeners) {
      for (const listener of listeners) {
        try {
          listener(event);
        } catch {
          // Ignore broken subscriber callbacks; stream cleanup handles closed sockets.
        }
      }
    }
    return event;
  }

  getStats(): {
    customerChannels: number;
    staffSubscribers: number;
    branchAvailabilityChannels: number;
  } {
    return {
      customerChannels: this.customerListeners.size,
      staffSubscribers: this.staffListeners.size,
      branchAvailabilityChannels: this.branchAvailabilityListeners.size
    };
  }
}
