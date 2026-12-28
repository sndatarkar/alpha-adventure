import { describe, expect, it } from "vitest";
import { emailPreviews, bookingConfirmed, leadReply, adminEnquiryAlert, fmtDate, htmlToText } from "./emailTemplates";

const BASE = "https://alphaadventures.in";

describe("email templates", () => {
  it("renders every template with subject, html and a tag-free text part", () => {
    const all = emailPreviews(BASE);
    expect(all.length).toBe(20);
    for (const { key, r } of all) {
      expect(r.subject, key).toBeTruthy();
      expect(r.html, key).toContain("<!doctype html>");
      expect(r.html, key).toContain(`${BASE}/assets/img/logo/logo.png`);
      expect(r.text, key).not.toMatch(/<[a-z]/i);
      expect(r.text.length, key).toBeGreaterThan(40);
    }
  });

  it("escapes customer- and catalog-supplied text", () => {
    const evil = "<script>alert(1)</script>";
    const b = { to: "a@b.co", reference: "AA-1", trekTitle: evil, departureDate: "2026-11-14", seats: 1, total: 100 };
    expect(bookingConfirmed(BASE, b).html).not.toContain("<script>");
    expect(leadReply(BASE, evil, "Re: hi", `hello ${evil}`).html).not.toContain("<script>");
    expect(adminEnquiryAlert(BASE, { name: evil, email: "x@y.z", phone: null, subject: null, message: evil }).html).not.toContain("<script>");
  });

  it("formats plain dates without timezone drift", () => {
    expect(fmtDate("2026-11-14")).toBe("Sat 14 Nov 2026");
    expect(fmtDate(null)).toBe("");
  });

  it("keeps link targets in the text part", () => {
    expect(htmlToText(`<p>Go <a href="https://x.test/a?b=1&amp;c=2">here</a></p>`)).toBe("Go here (https://x.test/a?b=1&c=2)");
  });

  it("receipt lists trek cost and room sharing separately for add-on room pricing", () => {
    const b = { to: "a@b.c", reference: "AA-1", trekTitle: "Eureks", departureDate: "2027-01-09", seats: 1, total: 250100,
      adults: 1, children: 0, priceAdult: 200, priceChild: 200, roomLines: [{ sharing: "triple" as const, quantity: 1, rate: 249900 }] };
    const addOn = bookingConfirmed(BASE, { ...b, roomPricing: "add_on" }).text;
    expect(addOn).toContain("Adults (1 × ₹2)");
    expect(addOn).toContain("Triple sharing (1 × ₹2,499)");
    const legacy = bookingConfirmed(BASE, b).text;
    expect(legacy).not.toContain("Adults (1 ×");
    expect(legacy).toContain("Triple sharing (1 × ₹2,499)");
  });

  it("receipt shows GST only when it was charged", () => {
    const b = { to: "a@b.c", reference: "AA-1", trekTitle: "Eureks", departureDate: "2027-01-09", seats: 1, total: 1889900, adults: 1, children: 0, priceAdult: 1799900 };
    expect(bookingConfirmed(BASE, { ...b, taxAmount: 90000 }).text).toMatch(/GST\s*₹900/);
    expect(bookingConfirmed(BASE, { ...b, taxAmount: 0 }).text).not.toContain("GST");
  });

  it("receipt names an admin's own sharing option safely", () => {
    const mail = bookingConfirmed(BASE, { to: "a@b.c", reference: "AA-1", trekTitle: "Eureks", departureDate: "2027-01-09", seats: 4, total: 1000000,
      adults: 4, children: 0, priceAdult: 200000, priceChild: 200000, roomPricing: "add_on", roomLines: [{ sharing: "x1", label: "Quad <b>tent</b>", quantity: 4, rate: 50000 }] });
    expect(mail.html).toContain("Quad &lt;b&gt;tent&lt;/b&gt; (4 × ₹500)");
  });
});
