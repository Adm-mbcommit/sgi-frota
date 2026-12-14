ALTER TABLE "vehicles" ADD COLUMN "usage_control" boolean DEFAULT true NOT NULL;--> statement-breakpoint
-- Virtus (TPQ6B05) da diretoria: entra no SGI só para controle de documentos (CRLV, IPVA,
-- licenciamento, seguro, alienação fiduciária). Fica com o diretor e não tem Comando de Bordo,
-- então não há viagens, abastecimentos nem km: "usage_control" = false o tira do painel e do checklist.
-- Dados lidos em 14/12/2026 no Google Drive da empresa:
--   CRLV 2026 (CRLVE_TPQ6B05_2026.pdf): VW/Virtus Exclusive 2025/2026, Renavam 01448414757,
--     chassi 9BWDJ6BZ6T4000987, em nome da Matias Brasil Engenharia (alienação fiduciária: Porto Seguro Consórcios).
--   Apólice Zurich 1399331 (Virtus.pdf, contratada pelo Santander AutoCompara): vigência
--     15/07/2026 a 15/07/2027, prêmio R$ 3.155,41 em 10 parcelas no débito em conta.
--   Contrato de alienação 741396 (Porto Seguro Administradora de Consórcios).
-- IPVA e licenciamento seguem o final de placa 5 (mesma regra da migração 0016): a confirmar
-- quando o Detran-SC publicar o calendário de 2027.
-- Se o veículo já foi cadastrado pela tela, só marca "sem controle de uso" e completa o modelo.
INSERT INTO "vehicles" ("organization_id", "plate", "name", "model", "ref_km", "status", "aliases", "usage_control")
SELECT o."id", 'TPQ6B05', 'VIRTUS', 'VW Virtus Exclusive 250TSI 1.4 AT 2025/2026', 0, 'ATIVO', ARRAY['VIRTUS', 'VIRTUSTPQ6B05'], false
FROM "organizations" o
WHERE EXISTS (SELECT 1 FROM "vehicles" v WHERE v."organization_id" = o."id")
ON CONFLICT ("organization_id", "plate") DO UPDATE SET
  "usage_control" = false,
  "model" = COALESCE("vehicles"."model", EXCLUDED."model"),
  "active" = true,
  "updated_at" = now();
--> statement-breakpoint
INSERT INTO "vehicle_documents" ("organization_id", "vehicle_id", "crlv", "ipva", "licensing", "insurance", "insurer", "policy", "links")
SELECT v."organization_id", v."id", DATE '2027-07-31', DATE '2027-05-31', DATE '2027-07-31', DATE '2027-07-15',
       'Zurich (Santander AutoCompara)', '1399331',
       jsonb_build_object(
         'crlv', 'https://drive.google.com/file/d/1RdiKWg_sSKjEAW_-VAHopXdt9SZjwK1h/view',
         'insurance', 'https://drive.google.com/file/d/1tk-4gUXbLl1foBuhmYEtpH-xGx-gE72l/view',
         'alienation', 'https://drive.google.com/file/d/1_dz9DKqhZwQbUkY_LJpEeRGBXuGH7miR/view')
FROM "vehicles" v
WHERE v."plate" = 'TPQ6B05'
ON CONFLICT ("vehicle_id") DO UPDATE SET
  "crlv" = COALESCE("vehicle_documents"."crlv", EXCLUDED."crlv"),
  "ipva" = COALESCE("vehicle_documents"."ipva", EXCLUDED."ipva"),
  "licensing" = COALESCE("vehicle_documents"."licensing", EXCLUDED."licensing"),
  "insurance" = GREATEST("vehicle_documents"."insurance", EXCLUDED."insurance"),
  "insurer" = COALESCE("vehicle_documents"."insurer", EXCLUDED."insurer"),
  "policy" = COALESCE("vehicle_documents"."policy", EXCLUDED."policy"),
  "links" = EXCLUDED."links" || "vehicle_documents"."links",
  "updated_at" = now();
