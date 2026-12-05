// Cloudflare Pages Function: POST /api/payfast
// Environment variables (Cloudflare dashboard > Pages > Settings > Variables, mark as Secret):
//   PAYFAST_MERCHANT_ID, PAYFAST_MERCHANT_KEY, PAYFAST_PASSPHRASE
//   PAYFAST_SANDBOX = "true" while testing (remove or set "false" to go live)

// Server-side price list: the browser is never trusted for amounts.
const PRODUCTS = {
  "honey-eucalyptus": { name: "Eucalyptus Raw Honey 500 ml", price: 150 },
  "honey-macadamia": { name: "Macadamia Raw Honey 500 ml", price: 150 },
  "honey-multiflora": { name: "Multi-Flora Raw Honey 500 ml", price: 150 },
};
const DELIVERY_FEE = 60;
const MIN_QTY = 6; // minimum jars per order

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

const enc = (v) =>
  encodeURIComponent(String(v).trim())
    .replace(/[!'()*~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%20/g, "+");

async function md5(text) {
  const buf = await crypto.subtle.digest("MD5", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request" }, 400); }

  const { items, customer: c } = body;
  if (!Array.isArray(items) || !items.length || !c) return json({ error: "Empty order" }, 400);

  let amount = 0, totalQty = 0;
  const lines = [];
  for (const it of items) {
    const p = PRODUCTS[it.id];
    const qty = Number.isInteger(it.qty) ? it.qty : 0;
    if (!p || qty < 1 || qty > 50) return json({ error: "Invalid item" }, 400);
    amount += p.price * qty;
    totalQty += qty;
    lines.push(`${qty} x ${p.name}`);
  }
  if (totalQty < MIN_QTY) return json({ error: `Minimum order is ${MIN_QTY} jars` }, 400);
  const deliver = c.mode === "deliver";
  if (deliver) amount += DELIVERY_FEE;

  const origin = new URL(request.url).origin;
  const sandbox = env.PAYFAST_SANDBOX === "true";
  const orderRef = "HONEY-" + Date.now();

  // Order of fields matters for the signature.
  const fields = {
    merchant_id: sandbox ? "10000100" : env.PAYFAST_MERCHANT_ID,
    merchant_key: sandbox ? "46f0cd694581a" : env.PAYFAST_MERCHANT_KEY,
    return_url: origin + "/#thanks",
    cancel_url: origin + "/#shop",
    name_first: String(c.first || "").slice(0, 100),
    name_last: String(c.last || "").slice(0, 100),
    email_address: String(c.email || "").slice(0, 100),
    cell_number: String(c.phone || "").replace(/\D/g, "").slice(0, 15),
    m_payment_id: orderRef,
    amount: amount.toFixed(2),
    item_name: "Honey order " + orderRef,
    item_description: lines.join(", ").slice(0, 255),
    custom_str1: (deliver ? "DELIVER: " + String(c.address || "") : "COLLECTION").slice(0, 255),
  };
  for (const k of Object.keys(fields)) if (!fields[k]) delete fields[k];

  let query = Object.entries(fields).map(([k, v]) => `${k}=${enc(v)}`).join("&");
  const pass = sandbox ? "" : env.PAYFAST_PASSPHRASE;
  if (pass) query += `&passphrase=${enc(pass)}`;
  fields.signature = await md5(query);

  return json({
    action: sandbox ? "https://sandbox.payfast.co.za/eng/process" : "https://www.payfast.co.za/eng/process",
    fields,
  });
}
