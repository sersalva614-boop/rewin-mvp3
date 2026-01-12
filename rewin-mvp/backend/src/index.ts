import express from 'express';
import cors from 'cors';
import Stripe from 'stripe';
import { z } from 'zod';

import { env, assertEnv } from './env.js';
import { prisma } from './prisma.js';

assertEnv();

const app = express();

// Stripe webhooks need raw body
app.post('/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) return res.status(400).send('Stripe not configured');
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: '2024-06-20' });
  const sig = req.headers['stripe-signature'];
  if (!sig || Array.isArray(sig)) return res.status(400).send('Missing signature');

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, env.STRIPE_WEBHOOK_SECRET);
  } catch (err: any) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.id) {
      await prisma.order.updateMany({
        where: { stripeCheckoutSessionId: session.id },
        data: { status: 'PAID' },
      });
    }
  }

  return res.json({ received: true });
});

app.use(express.json());
app.use(cors({ origin: env.FRONTEND_URL }));

app.get('/health', (_req, res) => res.json({ ok: true }));

const conditionLabel = (c: string) => (c === 'EXCELENTE' ? 'Excelente' : 'Muy bueno');

app.get('/api/products', async (_req, res) => {
  const products = await prisma.product.findMany({
    where: { active: true },
    include: { variants: true },
    orderBy: { model: 'asc' },
  });

  res.json(
    products.map((p) => ({
      id: p.id,
      brand: p.brand,
      model: p.model,
      slug: p.slug,
      title: p.title,
      fromPriceEur: p.variants.length ? Math.min(...p.variants.map((v) => v.priceEur)) : null,
      variants: p.variants
        .map((v) => ({
          id: v.id,
          storageGb: v.storageGb,
          condition: v.condition,
          conditionLabel: conditionLabel(v.condition),
          batteryMinPercent: v.batteryMinPercent,
          priceEur: v.priceEur,
          stock: v.stock,
          esimOnly: v.esimOnly,
        }))
        .sort((a, b) => a.storageGb - b.storageGb || a.condition.localeCompare(b.condition)),
    }))
  );
});

app.get('/api/products/:slug', async (req, res) => {
  const product = await prisma.product.findUnique({
    where: { slug: req.params.slug },
    include: { variants: true },
  });
  if (!product) return res.status(404).json({ error: 'Not found' });

  return res.json({
    id: product.id,
    brand: product.brand,
    model: product.model,
    slug: product.slug,
    title: product.title,
    description: product.description,
    variants: product.variants
      .map((v) => ({
        id: v.id,
        storageGb: v.storageGb,
        condition: v.condition,
        conditionLabel: conditionLabel(v.condition),
        batteryMinPercent: v.batteryMinPercent,
        priceEur: v.priceEur,
        stock: v.stock,
        esimOnly: v.esimOnly,
      }))
      .sort((a, b) => a.storageGb - b.storageGb || a.condition.localeCompare(b.condition)),
  });
});

// Variant detail
app.get("/api/variants/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });
  const variant = await prisma.variant.findUnique({ where: { id }, include: { product: true } });
  if (!variant) return res.status(404).json({ error: "Not found" });
  return res.json({
    id: variant.id,
    storageGb: variant.storageGb,
    condition: variant.condition,
    conditionLabel: conditionLabel(variant.condition),
    batteryMinPercent: variant.batteryMinPercent,
    priceEur: variant.priceEur,
    stock: variant.stock,
    esimOnly: variant.esimOnly,
    product: { id: variant.product.id, model: variant.product.model, slug: variant.product.slug }
  });
});

const CheckoutSchema = z.object({
  variantId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(3).default(1),
  customer: z.object({
    email: z.string().email(),
    name: z.string().min(1),
    phone: z.string().optional(),
  }),
  shipping: z.object({
    addressLine1: z.string().min(3),
    addressLine2: z.string().optional(),
    postalCode: z.string().min(4),
    city: z.string().min(2),
    province: z.string().min(2),
  }),
});

app.post('/api/checkout/session', async (req, res) => {
  if (!env.STRIPE_SECRET_KEY) return res.status(500).json({ error: 'Stripe not configured' });

  const parsed = CheckoutSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const { variantId, quantity, customer, shipping } = parsed.data;
  const variant = await prisma.variant.findUnique({ where: { id: variantId }, include: { product: true } });
  if (!variant) return res.status(404).json({ error: 'Variant not found' });
  if (variant.stock < quantity) return res.status(409).json({ error: 'No stock available' });

  // Simple MVP: decrement stock immediately.
  await prisma.variant.update({ where: { id: variantId }, data: { stock: { decrement: quantity } } });

  const total = variant.priceEur * quantity;
  const order = await prisma.order.create({
    data: {
      email: customer.email,
      shippingName: customer.name,
      shippingPhone: customer.phone,
      shippingAddressLine1: shipping.addressLine1,
      shippingAddressLine2: shipping.addressLine2,
      shippingPostalCode: shipping.postalCode,
      shippingCity: shipping.city,
      shippingProvince: shipping.province,
      totalEur: total,
      status: 'PENDING_PAYMENT',
      items: { create: { variantId: variant.id, quantity, unitPriceEur: variant.priceEur } },
    },
  });

  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: '2024-06-20' });
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    success_url: `${env.FRONTEND_URL}/checkout/success?orderId=${order.id}`,
    cancel_url: `${env.FRONTEND_URL}/checkout/cancel?orderId=${order.id}`,
    customer_email: customer.email,
    line_items: [
      {
        quantity,
        price_data: {
          currency: 'eur',
          unit_amount: variant.priceEur * 100,
          product_data: {
            name: `${variant.product.model} reacondicionado`,
            description: `${variant.storageGb}GB · ${conditionLabel(variant.condition)} · Batería ≥ ${variant.batteryMinPercent}%`,
          },
        },
      },
    ],
    metadata: { rewin_order_id: String(order.id) },
  });

  await prisma.order.update({ where: { id: order.id }, data: { stripeCheckoutSessionId: session.id } });
  return res.json({ checkoutUrl: session.url, orderId: order.id });
});

app.get('/api/orders/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });

  const order = await prisma.order.findUnique({
    where: { id },
    include: { items: { include: { variant: { include: { product: true } } } } },
  });
  if (!order) return res.status(404).json({ error: 'Not found' });

  return res.json({
    id: order.id,
    status: order.status,
    totalEur: order.totalEur,
    email: order.email,
    items: order.items.map((i) => ({
      quantity: i.quantity,
      unitPriceEur: i.unitPriceEur,
      model: i.variant.product.model,
      storageGb: i.variant.storageGb,
      conditionLabel: conditionLabel(i.variant.condition),
    })),
  });
});

app.listen(env.PORT, () => {
  console.log(`Rewin backend listening on http://localhost:${env.PORT}`);
});
