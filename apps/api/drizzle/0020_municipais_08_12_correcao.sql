-- CNDs municipais (Prefeitura de Lages) emitidas em 08/12/2026, válidas até 07/01/2027 (datas conferidas nos PDFs).
-- Substitui a 0019, que foi publicada vazia por engano.
-- Só substitui se a nova vencer depois da que está no SGI (não desfaz atualização feita na tela).
UPDATE "certificates" c
SET "issued_on" = DATE '2026-12-08', "expires_on" = DATE '2027-01-07', "expiry_estimated" = false,
    "link" = 'https://drive.google.com/file/d/' || x.file || '/view', "updated_at" = now()
FROM "companies" co,
  (VALUES ('26.951.857/0001-80', '1GqPL5WS9iBLTBKVx-LOrfNkHdlriRfEa'),
          ('44.801.324/0001-02', '1yG312S7Jw6PdtujlpjYdV67ix7knV9mj')
  ) AS x(cnpj, file)
WHERE c."company_id" = co."id" AND co."cnpj" = x.cnpj AND c."kind" = 'MUNICIPAL'
  AND (c."expires_on" IS NULL OR c."expires_on" < DATE '2027-01-07');
