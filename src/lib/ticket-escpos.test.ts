import { describe, expect, it } from "vitest";
import { orderCode } from "./order-code";
import { renderTicketEscPos, wrap } from "./ticket-escpos";
import type { TicketOrder } from "./ticket-html";

const order: TicketOrder = {
  orderNumber: 42,
  orderSeries: null,
  orderType: "delivery",
  tableNumber: null,
  customerName: "Jürgen Müller",
  customerPhone: "+49 7531 123456",
  requestedFor: null,
  deliveryAddress: { street: "Bodanstraße 12", zip: "78462", city: "Konstanz", note: "2. OG" },
  paymentStatus: "paid",
  paymentProvider: "stripe",
  paymentMethod: "apple_pay",
  discountCents: 0,
  discountPoints: 0,
  giftCardDiscountCents: 0,
  giftCardLast4: null,
  totalCents: 2580,
  currency: "EUR",
  createdAt: new Date("2026-10-09T17:30:00Z"),
  items: [{ name: "Butter Chicken mit extra Soße und Naan", quantity: 2, priceCents: 1290 }],
};

const bytes = (u8: Uint8Array): number[] => Array.from(u8);
const has = (hay: number[], needle: number[]): boolean =>
  hay.some((_, i) => needle.every((b, j) => hay[i + j] === b));
const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

describe("ESC/POS kitchen ticket", () => {
  const out = bytes(
    renderTicketEscPos(
      order,
      { name: "Rangla Punjab Restaurant · Konstanz" },
      { navQrData: "https://x.test/d/1" },
    ),
  );

  it("starts with init, leaves Chinese mode and selects code page 858", () => {
    expect(out.slice(0, 7)).toEqual([0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x74, 19]);
  });

  it("prints German umlauts, ß and the € sign in code page 858", () => {
    // "Jürgen Müller": ü = 0x81
    expect(has(out, [...ascii("J"), 0x81, ...ascii("rgen M"), 0x81, ...ascii("ller")])).toBe(true);
    // "Bodanstraße": ß = 0xE1
    expect(has(out, [...ascii("Bodanstra"), 0xe1, ...ascii("e")])).toBe(true);
    // "€" = 0xD5 in PC858, never the letters EUR.
    expect(out.includes(0xd5)).toBe(true);
    expect(has(out, ascii("EUR"))).toBe(false);
  });

  it("carries the order number, the payment banner, the driver QR and two cuts (ticket + kitchen copy)", () => {
    expect(has(out, ascii(orderCode(null, 42)))).toBe(true);
    expect(has(out, ascii("ONLINE BEZAHLT (APPLE PAY)"))).toBe(true);
    expect(has(out, [0x1d, 0x28, 0x6b])).toBe(true);
    const cuts = out.filter((_, i) => out[i] === 0x1d && out[i + 1] === 0x56).length;
    expect(cuts).toBe(2);
  });

  it("leaves the kitchen copy off on request", () => {
    const solo = bytes(renderTicketEscPos(order, { name: "X" }, { kitchenCopy: false }));
    const cuts = solo.filter((_, i) => solo[i] === 0x1d && solo[i + 1] === 0x56).length;
    expect(cuts).toBe(1);
  });

  it("wraps to the paper: no printed line wider than 32 columns on 58 mm", () => {
    const narrow = bytes(
      renderTicketEscPos(order, { name: "X" }, { paper: 58, kitchenCopy: false }),
    );
    // Split on line feeds and drop control sequences' bytes < 0x20 except text.
    const lines: number[][] = [[]];
    for (const b of narrow) {
      if (b === 0x0a) lines.push([]);
      else lines[lines.length - 1]!.push(b);
    }
    const printable = lines.map((l) => l.filter((b) => b >= 0x20).length);
    expect(Math.max(...printable)).toBeLessThanOrEqual(40); // 32 + a few command bytes ≥ 0x20
    expect(
      wrap("ein sehr langer Gerichtname der umbrechen muss", 12).every((l) => l.length <= 12),
    ).toBe(true);
  });
});

describe("ESC/POS head lines (owner, 2026-12-12)", () => {
  const pickup: TicketOrder = {
    ...order,
    orderType: "takeaway",
    deliveryAddress: null,
    requestedFor: new Date("2026-12-12T15:30:00Z"),
    createdAt: new Date("2026-12-12T15:08:00Z"),
    paymentStatus: "unpaid",
    paymentProvider: null,
    paymentMethod: null,
  };
  const text = (u8: Uint8Array): string => String.fromCharCode(...Array.from(u8));

  it("prints the order type opposite the date and time, on both copies", () => {
    const out = text(renderTicketEscPos(pickup, { name: "Maaji" }, { paper: 58 }));
    const line = "12.12.26, 16:08" + " ".repeat(32 - 15 - 8) + "ABHOLUNG";
    expect(out.split(line).length - 1).toBe(2);
  });

  it("prints how the guest pays opposite the planned time", () => {
    const cash = text(renderTicketEscPos(pickup, { name: "Maaji" }, { paper: 58 }));
    expect(cash).toContain("Geplant f\u0081r 16:30 Uhr" + " ".repeat(32 - 21 - 3) + "Bar");
    const paypal = text(
      renderTicketEscPos(
        { ...pickup, paymentStatus: "paid", paymentProvider: "paypal" },
        { name: "Maaji" },
        { paper: 58, kitchenCopy: false },
      ),
    );
    expect(paypal).toMatch(/Geplant f\u0081r 16:30 Uhr +PayPal/);
    const card = text(
      renderTicketEscPos(
        { ...pickup, paymentStatus: "paid", paymentProvider: "stripe" },
        { name: "Maaji" },
        { paper: 58, kitchenCopy: false },
      ),
    );
    expect(card).toMatch(/Geplant f\u0081r 16:30 Uhr +Karte/);
  });

  it("still names the payment when there is no planned time", () => {
    const asap = text(
      renderTicketEscPos(
        { ...pickup, requestedFor: null },
        { name: "Maaji" },
        { paper: 58, kitchenCopy: false },
      ),
    );
    expect(asap).toContain("Bar");
  });
});

describe("ESC/POS offer lines", () => {
  it("puts the € first and says the regular price under an offer dish", () => {
    const out = bytes(
      renderTicketEscPos(
        { ...order, items: [{ name: "Dal", quantity: 1, priceCents: 900, basePriceCents: 1100 }] },
        { name: "Rangla Punjab" },
        { kitchenCopy: false },
      ),
    );
    // "€ 9,00" — € (0xD5), a space, then the amount.
    expect(has(out, [0xd5, ...ascii(" 9,00")])).toBe(true);
    expect(has(out, [...ascii("statt "), 0xd5, ...ascii(" 11,00")])).toBe(true);
  });
});
