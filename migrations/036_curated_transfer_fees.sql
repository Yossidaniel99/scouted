-- Reported transfer fees researched from a reputable public source, used only
-- when the data source records the transfer without a fee. Every row carries
-- the source name, URL and publication date.
create table if not exists curated_transfer_fees (
  api_player_id integer not null,
  transfer_date date not null,
  fee_millions numeric(12, 3) not null,
  fee_currency_note text,
  source_name text not null,
  source_url text not null,
  source_date date not null,
  added_at timestamptz not null default now(),
  primary key (api_player_id, transfer_date)
);

insert into curated_transfer_fees
  (api_player_id, transfer_date, fee_millions, fee_currency_note, source_name, source_url, source_date)
values
  (21138, '2025-06-09', 37, 'EUR 37m plus EUR 6m potential add-ons', 'The Athletic',
   'https://www.nytimes.com/athletic/6406767/2025/06/09/man-city-sign-rayan-ait-nouri/', '2025-06-09')
on conflict (api_player_id, transfer_date) do nothing;
