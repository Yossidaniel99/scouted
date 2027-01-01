-- Second batch of reported transfer fees, base fee, EUR as reported by the source.
insert into curated_transfer_fees
  (api_player_id, transfer_date, fee_millions, fee_currency_note, source_name, source_url, source_date)
values
  (361497, '2025-06-01', 58, 'EUR 58m', 'EFE', 'https://efe.com/other-news/2025-05-17/dean-huijsen/', '2025-05-17'),
  (18979, '2025-07-26', 65.764, 'EUR 65.764m fixed; EUR 76.021m total with bonuses, per Sporting statement', 'Sporten', 'https://en.sporten.com/sporting-reveal-the-exact-transfer-fee-for-gyokeres/', '2025-07-27'),
  (367636, '2026-06-30', 70, 'EUR 70m', 'L''Equipe', 'https://www.lequipe.fr/Football/Actualites/Mercato-liverpool-achete-pour-70-millions-d-euros-le-rennais-jeremy-jacquet-qui-rejoindra-les-reds-en-fin-de-saison/1638932', '2026-02-02'),
  (206254, '2025-06-30', 47, 'EUR 47m', 'Transfermarkt', 'https://www.transfermarkt.com.tr/liverpooldan-47-milyon-euroluk-transfer-milos-kerkez-resmen-kirmizi-forma-giydi/view/news/456063', '2025-06-26'),
  (138908, '2026-06-30', 135, 'EUR 135m', 'Eurosport', 'https://www.eurosport.es/futbol/mercado-de-fichajes-2026/2026/oficial-traspaso-elliot-anderson-manchester-city-cifra-millones-nottingham-forest-fichaje-maresca_sto23315486/story.shtml', '2026-07-02'),
  (404891, '2026-08-02', 30, 'EUR 30m reported', 'AP News', 'https://apnews.com/article/dortmund-karetsas-transfer-genk-be2cc15545ae2a46fa5978ec94d18f59', '2026-08-03'),
  (67971, '2026-01-18', 23, 'EUR 23m', 'Eurosport', 'https://www.eurosport.de/fussball/premier-league/2025-2026/marc-guehi-wechselt-von-crystal-palace-zu-manchester-city-innenverteidiger-kostet-23-mio.-euro-und-erhalt-vertrag-bis-2031_sto23260854/story.shtml', '2026-01-19'),
  (10135, '2026-08-07', 87.5, 'EUR 87.5m fee agreed', 'Transfermarkt', 'https://www.transfermarkt.us/arsenal-agree-fee-with-newcastle-for-bruno-guimaraes-transfer/view/news/481886', '2026-08-05'),
  (927, '2026-07-24', 40, 'EUR 40m reported', 'beIN Sports', 'https://www.beinsports.com/en-us/soccer/ligue-1/articles/lee-completes-40m-switch-from-psg-to-atletico-madrid-2026-07-25', '2026-07-25'),
  (5996, '2026-08-31', 145, 'EUR 145m', 'Transfermarkt', 'https://www.transfermarkt.com/-euro-145m-fee-every-transfer-record-enzo-fernandezs-man-city-move-breaks-revealed/view/news/484641', '2026-09-02'),
  (340077, '2026-08-31', 65, 'EUR 65m', 'L''Equipe', 'https://www.lequipe.fr/Football/Actualites/Mercato-matias-fernandez-pardo-quitte-lille-et-rejoint-newcastle-contre-65-millions-d-euros/1715218', '2026-08-31')
on conflict (api_player_id, transfer_date) do nothing;
