-- FGTS (CRF) da Matias 44: validade de 03/12/2026 a 01/01/2027 (conferida no PDF enviado em 15/12/2026).
-- Só substitui se vencer depois da que está no SGI (não desfaz atualização feita na tela).
UPDATE "certificates" c
SET "issued_on" = DATE '2026-12-03', "expires_on" = DATE '2027-01-01', "expiry_estimated" = false,
    "link" = 'https://drive.google.com/file/d/16NXX9V0056t_xcIsmwf8JPkNS7VXW_MS/view', "updated_at" = now()
FROM "companies" co
WHERE c."company_id" = co."id" AND co."cnpj" = '44.801.324/0001-02' AND c."kind" = 'FGTS'
  AND (c."expires_on" IS NULL OR c."expires_on" < DATE '2027-01-01');
