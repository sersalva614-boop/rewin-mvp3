import fs from 'node:fs';
import path from 'node:path';
import { prisma } from './prisma.js';

function conditionToEnum(condition: string) {
  const c = condition.toLowerCase();
  return c.includes('excelente') ? 'EXCELENTE' : 'MUY_BUENO';
}

async function main() {
  const seedPath = process.env.SEED_JSON_PATH || path.resolve(process.cwd(), 'src/seed-data.json');
  const seed = JSON.parse(fs.readFileSync(seedPath, 'utf-8')) as {
    products: Array<{ brand: string; model: string; slug: string; title: string; active: boolean }>;
    variants: Array<{ product_id: number; storage_gb: number; condition: string; battery_min_percent: number; price_eur: number; stock: number; supplier_cost_min?: number }>;
    units: Array<{ brand: string; model: string; storage_gb: number; condition: string; is_esim_only: boolean; qty: number; supplier_cost_eur: number; supplier: string; Grade?: string }>;
  };

  // Clean
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.variant.deleteMany();
  await prisma.product.deleteMany();
  await prisma.user.deleteMany();

  // Products
  const productIdMap = new Map<string, number>();
  for (const p of seed.products) {
    const created = await prisma.product.create({
      data: { brand: p.brand, model: p.model, slug: p.slug, title: p.title, active: p.active },
    });
    productIdMap.set(`${p.brand}|${p.model}`, created.id);
  }

  // Variants
  const variantKeyToId = new Map<string, number>();
  for (const v of seed.variants) {
    // find product by model text (seed uses synthetic ids). We'll match by order in seed.products.
    // We reconstruct by looking up the product referenced in seed.products position.
    // Safer: derive from units aggregation as fallback.
  }

  // Build variants from units aggregation (source of truth)
  const agg = new Map<string, { productId: number; storageGb: number; condition: 'EXCELENTE'|'MUY_BUENO'; stock: number; priceEur: number; esimOnly: boolean; supplierCostMin: number }>();

  for (const u of seed.units) {
    const productId = productIdMap.get(`${u.brand}|${u.model}`);
    if (!productId) continue;
    const condition = conditionToEnum(u.condition);
    const key = `${productId}|${u.storage_gb}|${condition}`;
    const current = agg.get(key);
    const supplierCost = u.supplier_cost_eur;
    if (!current) {
      agg.set(key, {
        productId,
        storageGb: u.storage_gb,
        condition,
        stock: u.qty,
        priceEur: 0,
        esimOnly: !!u.is_esim_only,
        supplierCostMin: supplierCost,
      });
    } else {
      current.stock += u.qty;
      current.esimOnly = current.esimOnly || !!u.is_esim_only;
      current.supplierCostMin = Math.min(current.supplierCostMin, supplierCost);
    }
  }

  // Simple pricing: use min supplier cost as base and apply fixed margin by generation (can be tuned)
  function marginForModel(model: string) {
    const m = model.match(/iPhone\s+(\d+)/i);
    const n = m ? Number(m[1]) : 11;
    if (n >= 14) return 0.20;
    if (n === 13) return 0.25;
    if (n === 12) return 0.30;
    return 0.35;
  }
  function psychoPrice(p: number) {
    const rounded = Math.ceil(p / 10) * 10 - 1;
    return Math.max(49, Math.round(rounded));
  }

  for (const [key, v] of agg.entries()) {
    const product = await prisma.product.findUnique({ where: { id: v.productId } });
    if (!product) continue;
    const price = psychoPrice(v.supplierCostMin * (1 + marginForModel(product.model)));

    const created = await prisma.variant.create({
      data: {
        productId: v.productId,
        storageGb: v.storageGb,
        condition: v.condition,
        batteryMinPercent: 85,
        priceEur: price,
        stock: v.stock,
        esimOnly: v.esimOnly,
      },
    });
    variantKeyToId.set(key, created.id);

    // create virtual units for traceability (optional)
    for (let i = 0; i < v.stock; i++) {
      await prisma.unit.create({
        data: {
          supplier: 'Kintex',
          supplierGrade: v.condition,
          supplierCostEur: v.supplierCostMin,
          isEsimOnly: v.esimOnly,
          condition: v.condition,
          variantId: created.id,
          status: 'IN_STOCK',
        },
      });
    }
  }

  console.log('✅ Seed complete', {
    products: await prisma.product.count(),
    variants: await prisma.variant.count(),
    units: await prisma.unit.count(),
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
