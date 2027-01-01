-- Reported transfer fees for recent moves the data source records without a fee.
-- Base fee only; add-ons excluded unless noted. EUR figures as reported by the source.
insert into curated_transfer_fees
  (api_player_id, transfer_date, fee_millions, fee_currency_note, source_name, source_url, source_date)
values
  (161800, '2026-07-22', 40, 'EUR 40m', 'The Athletic', 'https://www.nytimes.com/athletic/7449773/2026/07/23/arsenal-christos-tzolis-transfer-club-brugge/', '2026-07-23'),
  (513776, '2026-08-05', 125, 'EUR 125m base, plus bonuses', 'ESPN', 'https://www.espn.com/soccer/story/_/id/49215309/yan-diomande-completes-big-money-transfer-real-madrid-rb-leipzig', '2026-08-05'),
  (392482, '2025-07-01', 35, 'EUR 35m (GBP 29.78m)', 'BBC Sport', 'https://www.bbc.co.uk/sport/football/articles/cpw7gn5kyreo', '2025-07-16'),
  (203224, '2025-06-30', 117.5, 'EUR 117.5m upfront; EUR 136.3m with add-ons', 'The Athletic', 'https://www.nytimes.com/athletic/6410031/2025/06/13/liverpool-transfer-wirtz-transfer-latest/', '2025-06-13'),
  (156477, '2025-06-10', 36.5, 'EUR 36.5m initial, plus EUR 6m', 'ESPN', 'https://www.espn.com/football/story/_/id/45479903/man-city-transfer-news-rayan-cherki-lyon-france', '2025-06-10'),
  (406244, '2026-07-16', 60, 'EUR 60m plus add-ons', 'Transfermarkt', 'https://www.transfermarkt.com/johan-manzambi-joins-aston-villa-sc-freiburg-receive-record-transfer-fee/view/news/483135', '2026-07-17'),
  (438688, '2026-08-25', 95, 'EUR 95m initial', 'The Athletic', 'https://www.nytimes.com/athletic/7378778/2026/08/23/man-city-transfers-ayyoub-bouaddi/', '2026-08-23'),
  (19170, '2026-07-20', 137, 'EUR 137m (GBP 117m)', 'The Athletic', 'https://www.nytimes.com/athletic/7454767/2026/07/21/morgan-rogers-chelsea-transfer/', '2026-07-21'),
  (161904, '2026-08-30', 125, 'EUR 125m upfront, plus up to EUR 20m add-ons', 'Transfermarkt', 'https://www.transfermarkt.us/bradley-barcola-completes-liverpool-move-from-psg-the-numbers-of-record-breaking-deal/view/news/483570', '2026-08-31'),
  (10329, '2025-07-02', 63.7, 'EUR 63.7m', 'Transfermarkt', 'https://www.transfermarkt.com/joao-pedro/transfers/spieler/626724/transfer_id/5744885', '2025-07-02'),
  (19281, '2026-01-08', 72, 'EUR 72m', 'Transfermarkt', 'https://www.transfermarkt.com/antoine-semenyo-completes-euro-72m-move-to-manchester-city-where-will-he-play-/view/news/472918', '2026-01-09'),
  (182718, '2025-07-01', 25, 'EUR 25m release clause plus CPI', 'FC Barcelona', 'https://www.fcbarcelona.com/en/football/first-team/news/4288930/fc-barcelona-sign-joan-garcia', '2025-06-18'),
  (7334, '2026-07-22', 22, 'EUR 22m initial, plus EUR 7m add-ons', 'ESPN', 'https://www.espn.com/soccer/story/_/id/49348762/barcelona-sign-karim-adeyemi-borussia-dortmund', '2026-07-23'),
  (341642, '2025-08-03', 44.18, 'EUR 44.18m', 'CNA', 'https://www.channelnewsasia.com/sport/chelsea-sign-dutch-defender-hato-ajax-5274686', '2025-08-03'),
  (182219, '2025-07-02', 42, 'EUR 42m fixed, plus variables', 'AS', 'https://as.com/futbol/primera/oficial-baena-ya-es-del-atletico-n/', '2025-07-02'),
  (138787, '2026-06-30', 80, 'EUR 80m', 'The Athletic', 'https://www.nytimes.com/athletic/6431483/2026/05/27/anthony-gordon-barcelona-newcastle-transfer/', '2026-05-27'),
  (1622, '2025-09-01', 35, 'EUR 35m reported', 'France 24', 'https://www.france24.com/en/live-news/20250902-man-city-sign-goalkeeper-donnarumma-from-psg', '2025-09-02'),
  (2864, '2025-09-01', 150, 'EUR 150m', 'L''Equipe', 'https://www.lequipe.fr/Football/Actualites/Mercato-le-transfert-d-alexander-isak-a-liverpool-acte-pour-150-millions-d-euros/1589477', '2025-09-01')
on conflict (api_player_id, transfer_date) do nothing;
