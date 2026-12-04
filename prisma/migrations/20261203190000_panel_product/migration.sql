-- Painel pessoal (tablet): catálogo de produtos. A foto fica na própria linha (bytea), já reduzida pelo cliente.

CREATE TABLE "panel_product" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" VARCHAR(80) NOT NULL,
  "description" VARCHAR(400),
  "photo" BYTEA,
  "photo_mime" VARCHAR(32),
  "photo_size" INTEGER,
  "photo_version" VARCHAR(40),
  "display_order" INTEGER NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "panel_product_identity_check" CHECK (
    "revision" > 0 AND length(btrim("name")) > 0 AND "name" = btrim("name") AND "name" !~ '[[:cntrl:]]'
    AND ("description" IS NULL OR (length(btrim("description")) > 0 AND "description" = btrim("description")))
  ),
  CONSTRAINT "panel_product_photo_check" CHECK (
    ("photo" IS NULL AND "photo_mime" IS NULL AND "photo_size" IS NULL AND "photo_version" IS NULL)
    OR (
      "photo" IS NOT NULL AND "photo_mime" IS NOT NULL AND "photo_mime" IN ('image/jpeg', 'image/png', 'image/webp')
      AND "photo_size" IS NOT NULL AND "photo_size" = octet_length("photo") AND "photo_size" BETWEEN 1 AND 2097152
      AND "photo_version" IS NOT NULL AND length("photo_version") > 0
    )
  )
);
CREATE INDEX "panel_product_display_order_id_idx" ON "panel_product"("display_order", "id");
