import type { OrderStatus } from '@coffee/shared';

export interface OrderRealtimeEvent {
  type: 'order.created' | 'order.updated';
  orderId: string;
  orderNumber: string;
  customerId: string;
  status: OrderStatus;
  updatedAt: string;
}

type OrderEventListener = (event: OrderRealtimeEvent) => void;

export class OrderRealtimeHub {
  private readonly customerListeners = new Map<string, Set<OrderEventListener>>();
  private readonly staffListeners = new Set<OrderEventListener>();

  subscribeCustomer(customerId: string, listener: OrderEventListener): () => void {
    let listeners = this.customerListeners.get(customerId);
    if (!listeners) {
      listeners = new Set();
      this.customerListeners.set(customerId, listeners);
    }
    listeners.add(listener);

    return () => {
      const current = this.customerListeners.get(customerId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.customerListeners.delete(customerId);
      }
    };
  }

  subscribeStaff(listener: OrderEventListener): () => void {
    this.staffListeners.add(listener);
    return () => {
      this.staffListeners.delete(listener);
    };
  }

  publishOrderEvent(event: OrderRealtimeEvent): void {
    const customerSubs = this.customerListeners.get(event.customerId);
    if (customerSubs) {
      for (const listener of customerSubs) {
        try {
          listener(event);
        } catch {
          // Ignore broken subscriber callbacks; stream cleanup handles closed sockets.
        }
      }
    }

    for (const listener of this.staffListeners) {
      try {
        listener(event);
      } catch {
        // Ignore broken subscriber callbacks; stream cleanup handles closed sockets.
      }
    }
  }

  getStats(): { customerChannels: number; staffSubscribers: number } {
    return {
      customerChannels: this.customerListeners.size,
      staffSubscribers: this.staffListeners.size
    };
  }
}
