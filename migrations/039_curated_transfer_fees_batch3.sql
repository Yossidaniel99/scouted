-- Third batch of reported transfer fees, base fee, EUR as reported by the source.
insert into curated_transfer_fees
  (api_player_id, transfer_date, fee_millions, fee_currency_note, source_name, source_url, source_date)
values
  (387521, '2026-07-13', 54, 'EUR 54m', 'L''Equipe', 'https://www.lequipe.fr/Football/Actualites/Mercato-brighton-se-renforce-avec-la-signature-de-luka-vuskovic-pour-un-montant-record-en-provenance-de-tottenham/1704236', '2026-07-14'),
  (404097, '2026-08-18', 25, 'EUR 25m fixed guaranteed, up to EUR 2m variable; 50% of economic rights, per FC Porto', 'FC Porto', 'https://www.fcporto.pt/pt/noticias/20260819-pt-rodrigo-mora-transferido-para-a-as-roma', '2026-08-19'),
  (271350, '2026-07-16', 40, 'EUR 40m', 'The Athletic', 'https://www.nytimes.com/athletic/7447268/2026/07/16/tarik-muharemovic-leeds-sassuolo-transfer/', '2026-07-16')
on conflict (api_player_id, transfer_date) do nothing;
