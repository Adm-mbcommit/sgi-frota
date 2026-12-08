-- Multas em aberto no DETRAN SC, consultadas em 08/12/2026 (planilha "Controle de Multas - Frota Matias",
-- pasta FROTA → MULTAS no Google Drive, onde também estão os PDFs dos autos e boletos).
-- TPX8A21 e TPQ6B05 estavam sem multa. Reaplicar não duplica (chave: número do auto).
INSERT INTO "traffic_fines" ("organization_id", "vehicle_id", "plate", "auto_number", "description", "location", "occurred_at", "occurred_raw",
  "amount", "detran_status", "defense_deadline", "due_date", "due_amount", "status", "auto_link", "boleto_link", "sheet_status", "sheet_notes", "checked_on", "source")
SELECT v."organization_id", v."id", x.plate, x.auto, x.descr, x.loc, (x.occ || '-03:00')::timestamptz, x.raw,
  x.amount::numeric, x.detran, x.defense::date, x.due::date, x.due_amount::numeric, x.status,
  'https://drive.google.com/file/d/' || x.auto_file || '/view',
  CASE WHEN x.boleto_file IS NULL THEN NULL ELSE 'https://drive.google.com/file/d/' || x.boleto_file || '/view' END,
  x.sheet_status, x.obs, DATE '2026-12-08', 'PLANILHA'
FROM "vehicles" v
JOIN (VALUES
  ('QXI9C75', 'P0dlw001pr', 'DIRIGIR VEICULO MANUSEANDO TELEFONE CELULAR', 'Av. Luiz de Camões, Coral - Lages/SC', '2026-10-13 09:09', '13/10/2026 09:09',
   '293.47', 'AUTUAÇÃO NOTIFICADA', '2026-12-03', NULL, NULL, 'ABERTA', '19pXT00AsqZFBR3Gnl76wm_Eg2pk3VpKC', NULL, 'Pendente',
   'Prazo de defesa/indicação vencido. Sem indicação do condutor gerou a multa 55329268N.'),
  ('QXI9C75', 'P0co7006ur', 'DIRIGIR VEICULO MANUSEANDO TELEFONE CELULAR', 'Av. Luiz de Camões, Coral - Lages/SC', '2026-10-16 10:50', '16/10/2026 10:50',
   '293.47', 'AUTUAÇÃO NOTIFICADA', '2026-12-04', NULL, NULL, 'ABERTA', '1vVd269z6vzt5H_Mpuym2kWZ8_uqtvLwz', NULL, 'Pendente',
   'Prazo de defesa/indicação vencido. Sem indicação do condutor pode gerar outra multa de R$ 586,94.'),
  ('QXI9C75', '55329268N', 'MULTA POR NÃO IDENTIF. DO INFRATOR, IMPOSTA À PESSOA JURÍDICA', 'Rua Lauro Müller, 142 - Lages/SC', '2026-12-04 09:00', '04/12/2026 09:00',
   '586.94', 'AUTUAÇÃO NOTIFICADA', '2027-01-20', NULL, NULL, 'ABERTA', '1-rVeSk9aiNr9tAapWAD1kMESOlgDee49', NULL, 'Pendente',
   'Gerada por não indicar o condutor do auto P0dlw001pr (celular).'),
  ('TPR0F55', 'N005395591', 'COND VEIC C/ DEFEITO NO SIST DE ILUM./SINALIZ./LAMP. QUEIMADA', 'BR-285 km 135 - Vacaria/RS', '2026-06-26 11:00', '26/06/2026 11:00',
   '130.16', 'PENALIDADE NOTIFICADA', '2026-08-21', '2027-03-19', '130.16', 'A_PAGAR', '1ImWZH7usG-zvqIONGiGm0lq20DV3-ftM', '1Yjy1seMnPGNe8UC_8aNMCBCjQPZ_6q60', 'A pagar', NULL),
  ('MFS7D92', '55240047N', 'MULTA POR NÃO IDENTIF. DO INFRATOR, IMPOSTA À PESSOA JURÍDICA', 'Rua Lauro Müller, 142 - Lages/SC', '2026-07-03 09:00', '03/07/2026 09:00',
   '586.94', 'PENALIDADE NOTIFICADA', '2026-08-20', '2026-11-30', '592.81', 'A_PAGAR', '1drK9JdocRkL34xPYwI6GblNcGU3vuy29', '10EgUL3nek1t-Fgm4mwGXrgoHRvo_fhI4', 'Vencido',
   'Boleto vencido em 30/11/2026. Gerada por não indicar o condutor do auto P0dlw000th (celular).')
) AS x(plate, auto, descr, loc, occ, raw, amount, detran, defense, due, due_amount, status, auto_file, boleto_file, sheet_status, obs) ON x.plate = v."plate"
ON CONFLICT ("organization_id", "auto_number") DO NOTHING;
