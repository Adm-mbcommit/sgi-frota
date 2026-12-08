-- O boleto da multa 55240047N (Uno MFS7D92) foi reemitido pelo DETRAN em 08/12/2026 com vencimento em 04/01/2027.
-- A primeira carga (0022) gravou o vencimento original (30/11/2026), que aparecia como "boleto vencido".
-- Só corrige se ainda estiver com a data antiga (não desfaz o que foi alterado na tela).
UPDATE "traffic_fines"
SET "due_date" = DATE '2027-01-04',
    "sheet_status" = 'A pagar',
    "sheet_notes" = 'Boleto reemitido em 08/12/2026, vence em 04/01/2027 (vencimento original 30/11/2026). Gerada por não indicar o condutor do auto P0dlw000th (celular)',
    "updated_at" = now()
WHERE "auto_number" = '55240047N' AND "due_date" = DATE '2026-11-30';
