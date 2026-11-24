import { describe, expect, it } from 'vitest';
import { OrderRealtimeHub, type OrderRealtimeEvent } from '../src/modules/realtime/hub.js';

describe('OrderRealtimeHub', () => {
  it('delivers order events only to the owning customer and all staff subscribers', () => {
    const hub = new OrderRealtimeHub();
    const customerAEvents: OrderRealtimeEvent[] = [];
    const customerBEvents: OrderRealtimeEvent[] = [];
    const staffEvents: OrderRealtimeEvent[] = [];

    const unsubA = hub.subscribeCustomer('cust-a', (e) => customerAEvents.push(e));
    const unsubB = hub.subscribeCustomer('cust-b', (e) => customerBEvents.push(e));
    const unsubStaff = hub.subscribeStaff((e) => staffEvents.push(e));

    const event: OrderRealtimeEvent = {
      type: 'order.updated',
      orderId: 'order-1',
      orderNumber: 'CF-1001',
      customerId: 'cust-a',
      status: 'preparing',
      updatedAt: '2026-11-19T12:00:00.000Z'
    };

    hub.publishOrderEvent(event);

    expect(customerAEvents).toEqual([event]);
    expect(customerBEvents).toEqual([]);
    expect(staffEvents).toEqual([event]);
    expect(hub.getStats()).toEqual({
      customerChannels: 2,
      staffSubscribers: 1,
      branchAvailabilityChannels: 0
    });

    const availEvents: number[] = [];
    const unsubAvail = hub.subscribeBranchAvailability('merch-1', 'branch-1', (e) =>
      availEvents.push(e.version)
    );
    expect(hub.getStats().branchAvailabilityChannels).toBe(1);
    hub.publishBranchAvailability({ merchantId: 'merch-1', branchId: 'branch-1', reason: 'order.reserved' });
    expect(availEvents).toEqual([1]);
    expect(hub.getBranchAvailabilityVersion('merch-1', 'branch-1')).toBe(1);

    unsubA();
    unsubB();
    unsubStaff();
    unsubAvail();

    expect(hub.getStats()).toEqual({
      customerChannels: 0,
      staffSubscribers: 0,
      branchAvailabilityChannels: 0
    });
  });
});
