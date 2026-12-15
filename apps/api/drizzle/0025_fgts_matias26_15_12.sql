-- FGTS (CRF) da Matias 26: validade de 11/12/2026 a 09/01/2027 (conferida no PDF enviado em 15/12/2026).
-- Só substitui se vencer depois da que está no SGI (não desfaz atualização feita na tela).
UPDATE "certificates" c
SET "issued_on" = DATE '2026-12-11', "expires_on" = DATE '2027-01-09', "expiry_estimated" = false,
    "link" = 'https://drive.google.com/file/d/1C32UckuPf_9ZC76rgyKuq7H1Z_OgPGy4/view', "updated_at" = now()
FROM "companies" co
WHERE c."company_id" = co."id" AND co."cnpj" = '26.951.857/0001-80' AND c."kind" = 'FGTS'
  AND (c."expires_on" IS NULL OR c."expires_on" < DATE '2027-01-09');
