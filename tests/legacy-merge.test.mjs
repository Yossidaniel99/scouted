import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import { matchLegacyPlayer } from "../src/lib/legacy-match.ts";

const cubarsi = {
  id: "cubarsi", name: "Pau Cubarsí", aliases: ["Cubarsí"],
  club: "Barcelona", birthDate: "2007-01-22", birthYear: 2007,
};
const vitinha = {
  id: "vitinha", name: "Vitinha", aliases: ["Vitinha"],
  club: "Paris Saint-Germain", birthDate: "2000-02-13", birthYear: 2000,
};

test("legacy matching handles compound surnames, accents, abbreviations and namesakes", () => {
  assert.equal(matchLegacyPlayer({
    apiPlayerId: 396623, name: "Pau Cubarsí Paredes", birthDate: "2007-01-22", club: "Barcelona",
  }, [cubarsi, vitinha])?.id, "cubarsi");
  assert.equal(matchLegacyPlayer({
    apiPlayerId: 396623, name: "P. Cubarsi", birthDate: "2007-01-22", club: "Barcelona",
  }, [cubarsi])?.id, "cubarsi");
  assert.equal(matchLegacyPlayer({
    apiPlayerId: 396623, name: "Pau Cubarci", birthDate: "2007-01-22", club: "Barcelona",
  }, [cubarsi])?.id, "cubarsi");
  assert.equal(matchLegacyPlayer({
    apiPlayerId: 281408, name: "Vítinha", birthDate: "2000-03-15", club: "Genoa",
  }, [vitinha]), null);
  assert.equal(matchLegacyPlayer({
    apiPlayerId: 128384, name: "Vitinha", birthDate: "2000-02-13", club: "Paris Saint Germain",
  }, [vitinha])?.id, "vitinha");
});

async function addPlayer(db, id, api, name, birth, club, price) {
  await db.query(
    "insert into players (id,api_player_id,name,short_name,initials,birth_date,position,position_group,club,club_short,club_color,league,current_price,price_valued,is_legacy_48) " +
    "values ($1,$2,$3,$3,'XX',$4::date,'CM','MF',$5,'XXX','#000000','Ligue 1',$6,true,$7)",
    [id, api, name, birth, club, price, !id.startsWith("p-")],
  );
}

test("migration merges duplicates, preserves records, and restores a wrongly linked player", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations")).filter(f => f.endsWith(".sql")).sort();
    for (const f of files.filter(f => f < "010")) await db.exec(await readFile("migrations/" + f, "utf8"));

    await addPlayer(db, "cubarsi", null, "Pau Cubarsí", "2007-01-22", "Barcelona", 85.2);
    await addPlayer(db, "p-396623", 396623, "Pau Cubarsí Paredes", "2007-01-22", "Barcelona", 32.42);
    await addPlayer(db, "vitinha", 281408, "Vitinha", "2000-03-15", "Genoa", 85.75);
    await addPlayer(db, "p-128384", 128384, "Vitinha", "2000-02-13", "Paris Saint Germain", 23.47);
    await addPlayer(db, "salah", null, "Mohamed Salah", "1992-06-15", "Trabzonspor", 39.75);

    await db.exec(
      "insert into holdings(user_id,player_id,shares,avg_cost) values " +
      "(2,'p-396623',10,20),(1,'p-396623',4,30),(1,'vitinha',5,80),(1,'p-128384',2,25);" +
      "insert into trades(user_id,player_id,side,shares,price,total) values (1,'p-396623','buy',4,30,120);" +
      "insert into price_history(player_id,price_date,price,change_pct,factors,origin) values " +
      "('cubarsi','2026-12-28',90,0,'[]','backfill')," +
      "('cubarsi','2026-12-30',85.2,-6,'{\"modelVersion\":\"v1.0\"}','daily')," +
      "('p-396623','2026-12-29',32,0,'{\"modelVersion\":\"v1.0\"}','daily')," +
      "('p-396623','2026-12-30',32.42,0,'{\"modelVersion\":\"v1.0\"}','daily');" +
      "insert into fixtures(api_fixture_id,league_id,league_name,status,home_team_id,away_team_id,home_team_name,away_team_name) values (1,61,'Ligue 1','FT',1,2,'A','B');" +
      "insert into player_match_stats(api_fixture_id,api_player_id,player_id,api_team_id,match_date,league_id,opponent_name,fixture_label) values " +
      "(1,281408,'vitinha',495,'2026-12-20',135,'X','X')," +
      "(1,128384,'p-128384',85,'2026-12-20',61,'X','X')," +
      "(1,396623,'p-396623',529,'2026-12-20',140,'X','X');"
    );

    await db.exec(await readFile("migrations/010_legacy_merge_rebase.sql", "utf8"));

    const players = Object.fromEntries((await db.query("select * from players")).rows.map(p => [p.id,p]));
    assert.equal(players.cubarsi.api_player_id,396623);
    assert.equal(players.cubarsi.name,"Pau Cubarsí");
    assert.equal(players.cubarsi.is_legacy_48,true);
    assert.equal(Number(players.cubarsi.current_price),32.42);
    assert.equal(players["p-396623"].active,false);
    assert.equal(players["p-396623"].merged_into,"cubarsi");
    assert.equal(players.vitinha.api_player_id,128384);
    assert.equal(players.vitinha.club,"Paris Saint Germain");
    assert.equal(players["p-128384"].merged_into,"vitinha");
    assert.equal(players["p-281408"].api_player_id,281408);
    assert.equal(players["p-281408"].club,"Genoa");
    assert.equal(players.salah.api_player_id,306);

    const holdings = (await db.query("select user_id,player_id,shares,avg_cost from holdings where player_id in ('cubarsi','vitinha','p-396623','p-128384') order by user_id,player_id")).rows;
    const c2=holdings.find(h=>Number(h.user_id)===2 && h.player_id==="cubarsi");
    assert.equal(c2.shares,40);
    assert.equal(Number(c2.avg_cost),60.65);
    assert.equal(holdings.find(h=>Number(h.user_id)===1 && h.player_id==="vitinha").shares,7);
    assert.equal((await db.query("select player_id from trades")).rows[0].player_id,"cubarsi");

    const history=(await db.query("select price_date::text as d,price from price_history where player_id='cubarsi' order by price_date")).rows;
    assert.deepEqual(history.map(h=>[h.d,Number(h.price)]),[["2026-12-28",90],["2026-12-29",32],["2026-12-30",32.42]]);
    const stats=(await db.query("select api_player_id,player_id from player_match_stats order by api_player_id")).rows;
    assert.deepEqual(stats.map(s=>s.player_id),["vitinha","p-281408","cubarsi"]);

    for (const table of ["holdings","trades","price_history","player_match_stats","player_injuries"]) {
      const n=(await db.query("select count(*)::int as n from " + table + " where player_id in ('p-396623','p-128384')")).rows[0].n;
      assert.equal(n,0);
    }
    await db.exec("select reconcile_legacy_players()");
    assert.equal((await db.query("select shares from holdings where user_id=2 and player_id='cubarsi'")).rows[0].shares,40);
    await assert.rejects(db.exec("update players set active=true where id='p-396623'"));
  } finally {
    await db.close();
  }
});
