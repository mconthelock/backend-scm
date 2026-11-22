export enum OrderStatus {
    DRAFT_APPROVAL = 0,
    ISSUED = 1,
    READ = 2,
    ACKNOWLEDGED = 3,
    PARTIAL_SHIPPED = 4,
    SHIPPED = 5,
    CLOSED = 6,
    PENDING_APPROVAL = 10,
    RETURNED = 11,
    REJECTED = 12,
    CANCELLED = 13,
}

export const OrderStatusNameMap: Record<number, string> = {
    [OrderStatus.DRAFT_APPROVAL]: 'DRAFT_APPROVAL',
    [OrderStatus.ISSUED]: 'ISSUED',
    [OrderStatus.READ]: 'READ',
    [OrderStatus.ACKNOWLEDGED]: 'ACKNOWLEDGED',
    [OrderStatus.PARTIAL_SHIPPED]: 'PARTIAL_SHIPPED',
    [OrderStatus.SHIPPED]: 'SHIPPED',
    [OrderStatus.CLOSED]: 'CLOSED',
    [OrderStatus.PENDING_APPROVAL]: 'PENDING_APPROVAL',
    [OrderStatus.RETURNED]: 'RETURNED',
    [OrderStatus.REJECTED]: 'REJECTED',
    [OrderStatus.CANCELLED]: 'CANCELLED',
};

export const OrderStatusCodeMap: Record<string, number> = {
    DRAFT_APPROVAL: OrderStatus.DRAFT_APPROVAL,
    ISSUED: OrderStatus.ISSUED,
    READ: OrderStatus.READ,
    ACKNOWLEDGED: OrderStatus.ACKNOWLEDGED,
    PARTIAL_SHIPPED: OrderStatus.PARTIAL_SHIPPED,
    SHIPPED: OrderStatus.SHIPPED,
    CLOSED: OrderStatus.CLOSED,
    PENDING_APPROVAL: OrderStatus.PENDING_APPROVAL,
    RETURNED: OrderStatus.RETURNED,
    REJECTED: OrderStatus.REJECTED,
    CANCELLED: OrderStatus.CANCELLED,
};
