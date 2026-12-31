#!/usr/bin/env bash
# Spustí všechny migrace proti čisté lokální databázi a projde scénáře.
# Vyžaduje lokální PostgreSQL 15+. Produkční databáze se nedotýká.
set -euo pipefail

HOST="${PGHOST:-/tmp}"
PORT="${PGPORT:-5433}"
USER="${PGUSER:-postgres}"
DB="${PGDATABASE:-foodtab_test}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PSQL="psql -h $HOST -p $PORT -U $USER -v ON_ERROR_STOP=1 -q"

VYSTUP="$(mktemp)"
trap 'rm -f "$VYSTUP"' EXIT

POCET=0

# Spustí psql nad jedním souborem a NIKDY nespolkne chybu.
#
# Dřív šel výstup rovnou do grepu (a u migrací do /dev/null). Filtr
# propouštěl jen řádky s OK a SELHALO, takže chybová hláška z psql
# zmizela: běh se po prvním pádu tiše utnul, seed se nespustil a
# závěrečný banner se nevypsal — a nikde nestálo proč. Test, který umí
# spadnout a vypadat přitom jako průchod, je horší než žádný.
#
# Filtrovaný výpis je proto až tady, z uloženého souboru, a jen pro
# čitelnost ÚSPĚŠNÉHO běhu. Při nenulovém návratovém kódu se vypíše
# všechno, co psql řekl, a skript skončí nenulově.
spustit() {
  if $PSQL -d "$DB" -f "$1" > "$VYSTUP" 2>&1; then
    return 0
  fi
  echo
  echo '=========================================================='
  echo " SELHALO: $(basename "$1")"
  echo '=========================================================='
  cat "$VYSTUP"
  echo
  return 1
}

# Migrace, harness a seed se obejít nedají: co po nich přijde, na nich
# stojí. Když spadne migrace, nemá cenu pouštět scénáře nad databází,
# která není celá.
spustit_nebo_konec() {
  if spustit "$1"; then
    return 0
  fi
  echo "Do pádu prošlo kontrol: $POCET"
  exit 1
}

# Scénáře naopak běží VŠECHNY. Jeden rozbitý nesmí schovat zbytek —
# CLAUDE.md, „Dvě relace v jednom repozitáři", pravidlo 4.
#
# Dřív se tu končilo hned první chybou. 3. 9. na tom spadl marketingový
# scénář a s ním celý běh: nedalo se poznat, jestli počet kontrol je
# celý obrázek, nebo jen to, co stihlo běžet před pádem. Teď se doběhne
# a na konci se vypíše, co spadlo.
SPADLE=""
spustit_scenar() {
  if spustit "$1"; then
    return 0
  fi
  SPADLE="$SPADLE $(basename "$1")"
  return 0
}

# Kolik kontrol proběhlo v posledním souboru. Sčítá se přes celý běh,
# aby byl useknutý běh vidět na první pohled podle nižšího čísla.
pricist_kontroly() {
  POCET=$(( POCET + $(grep -c 'OK    ' "$VYSTUP" || true) ))
}

dropdb -h "$HOST" -p "$PORT" -U "$USER" --if-exists "$DB"
createdb -h "$HOST" -p "$PORT" -U "$USER" "$DB"

# Napodobenina prostředí Supabase (auth.users, auth.uid, role). V produkci
# tohle dodává samo Supabase — soubor se tam nikdy nepouští.
spustit_nebo_konec "$ROOT/supabase/tests/00_harness.sql"

for f in "$ROOT"/supabase/migrations/*.sql; do
  printf '%-52s' "$(basename "$f")"
  spustit_nebo_konec "$f"
  echo "OK"
done

echo
for t in etapa0_scenar krok2_scenar krok3_scenar krok4_scenar krok5_scenar krok6_scenar krok7_scenar krok8_scenar krok9_scenar krok10_scenar krok11_scenar krok12_scenar krok13_scenar krok14_scenar krok15_scenar krok16_scenar krok17_scenar krok19_scenar krok20_scenar krok21_scenar krok22_scenar krok23_scenar krok24_scenar krok25_scenar krok26_scenar krok27_scenar krok28_scenar krok29_scenar krok30_scenar krok31_scenar krok32_scenar krok33_scenar krok34_scenar krok35_scenar krok36_scenar krok37_scenar krok38_scenar krok39_scenar krok40_scenar krok41_scenar krok42_scenar krok43_scenar krok44_scenar krok45_scenar krok46_scenar krok47_scenar krok48_scenar krok49_scenar krok50_scenar krok51_scenar krok52_scenar krok53_scenar krok54_scenar krok55_scenar krok56_scenar krok57_scenar krok58_scenar krok59_scenar krok60_scenar krok61_scenar krok62_scenar krok63_scenar krok64_scenar krok65_scenar krok66_scenar krok67_scenar krok68_scenar krok69_scenar krok70_scenar krok71_scenar krok72_scenar krok73_scenar krok74_scenar krok75_scenar krok76_scenar krok77_scenar krok78_scenar krok79_scenar krok80_scenar krok81_scenar krok82_scenar krok83_scenar krok84_scenar krok85_scenar krok86_scenar krok87_scenar krok88_scenar krok89_scenar krok90_scenar krok91_scenar krok92_scenar krok93_scenar krok94_scenar krok95_scenar krok96_scenar krok97_scenar krok98_scenar krok99_scenar krok100_scenar krok101_scenar krok102_scenar krok103_scenar krok104_scenar krok105_scenar krok106_scenar krok107_scenar krok108_scenar krok109_scenar krok110_scenar krok111_scenar krok112_scenar krok113_scenar krok114_scenar krok115_scenar krok116_scenar krok117_scenar krok118_scenar krok119_scenar krok130_scenar krok131_scenar krok140_scenar krok141_scenar krok142_scenar krok143_scenar krok144_scenar krok145_scenar; do
  spustit_scenar "$ROOT/supabase/tests/$t.sql"
  grep -E '^(==|psql.*(OK |SELHALO))| VŠECHNY| KROK' "$VYSTUP" \
    | sed 's/^psql[^ ]* NOTICE: //' || true
  pricist_kontroly
done

# Marketing má vlastní číselnou řadu (marketingN_scenar.sql), oddělenou
# od provozní krokN_scenar.sql — CLAUDE.md, „Dvě relace v jednom
# repozitáři", pravidlo 3. Vlastní smyčka, ať přidání dalšího scénáře
# v jednom modulu nikdy nevyžaduje úpravu řádku patřícího tomu druhému.
echo
for t in marketing1_scenar marketing2_scenar marketing3_scenar marketing4_scenar marketing5_scenar marketing6_scenar marketing7_scenar marketing8_scenar marketing9_scenar marketing10_scenar marketing11_scenar marketing12_scenar marketing13_scenar marketing14_scenar marketing15_scenar marketing16_scenar; do
  spustit_scenar "$ROOT/supabase/tests/$t.sql"
  grep -E '^(==|psql.*(OK |SELHALO))| VŠECHNY| MARKETING' "$VYSTUP" \
    | sed 's/^psql[^ ]* NOTICE: //' || true
  pricist_kontroly
done

# Seed testovacích dat. Není součástí migrací a v ostrém provozu se nepouští,
# ale překlep nebo porušené omezení v něm se jinak pozná až ve chvíli, kdy ho
# někdo ručně vkládá do SQL editoru. Kontroluje se i to, že opakovaný běh
# nic nezaloží podruhé — seed se pouští víckrát a nesmí data zdvojovat.
echo
echo '== Seed testovacích dat =================================='

pocty() {
  psql -h "$HOST" -p "$PORT" -U "$USER" -d "$DB" -tAc "select
    (select count(*) from public.employees)
      || '/' || (select count(*) from public.shifts)
      || '/' || (select count(*) from public.tasks)
      || '/' || (select count(*) from public.checklist_items)
      || '/' || (select count(*) from public.announcements)"
}

pocty_marketing() {
  psql -h "$HOST" -p "$PORT" -U "$USER" -d "$DB" -tAc "select
    (select count(*) from public.marketing_nastaveni)
      || '/' || (select count(*) from public.marketing_menu)
      || '/' || (select count(*) from public.marketing_menu_polozky)
      || '/' || (select count(*) from public.marketing_kampane)
      || '/' || (select count(*) from public.marketing_prispevky)
      || '/' || (select count(*) from public.marketing_verze)
      || '/' || (select count(*) from public.marketing_schvaleni)
      || '/' || (select count(*) from public.marketing_odkazy)"
}

spustit_nebo_konec "$ROOT/supabase/seed/test-provoz.sql"
sed -n 's/^psql[^ ]* NOTICE:  /  /p' "$VYSTUP" || true

# Seed marketingu je zvlášť od provozního: jsou to dva moduly a jeden
# běží i tam, kde ten druhý nemá co zakládat.
spustit_nebo_konec "$ROOT/supabase/seed/test-marketing.sql"
sed -n 's/^psql[^ ]* NOTICE:  /  /p' "$VYSTUP" || true

PRVNI="$(pocty)"
PRVNI_M="$(pocty_marketing)"
echo "  OK    seed proběhl proti čisté databázi ($PRVNI, marketing $PRVNI_M)"
POCET=$(( POCET + 1 ))

# Podruhé. Seed se pouští opakovaně po každém přestavění databáze
# a nesmí data zdvojovat.
spustit_nebo_konec "$ROOT/supabase/seed/test-provoz.sql"
spustit_nebo_konec "$ROOT/supabase/seed/test-marketing.sql"
DRUHY="$(pocty)"
DRUHY_M="$(pocty_marketing)"

if [ "$PRVNI" = "$DRUHY" ]; then
  echo "  OK    opakovaný běh nic nezaložil podruhé"
  POCET=$(( POCET + 1 ))
else
  echo "SELHALO: opakovaný seed změnil data ($PRVNI → $DRUHY)"
  echo "Do pádu prošlo kontrol: $POCET"
  exit 1
fi

# Marketing se měří zvlášť. Kdyby se přičetl k číslům výš, poznalo by
# se sice, že se něco zdvojilo, ale ne CO — a hledalo by se to v seedu
# provozu, kde to není.
if [ "$PRVNI_M" = "$DRUHY_M" ]; then
  echo "  OK    a marketing taky ne"
  POCET=$(( POCET + 1 ))
else
  echo "SELHALO: opakovaný seed marketingu změnil data ($PRVNI_M → $DRUHY_M)"
  echo "Do pádu prošlo kontrol: $POCET"
  exit 1
fi

echo
echo '=========================================================='
if [ -n "$SPADLE" ]; then
  # Nejdřív se doběhne, teprve pak se skončí nenulově. Jinak se nedá
  # poznat, jestli je počet kontrol celý obrázek, nebo jen to, co
  # stihlo běžet před pádem.
  echo " SPADLÉ SCÉNÁŘE:$SPADLE"
  echo " Kontrol prošlo: $POCET (bez těch ze spadlých souborů)"
  echo '=========================================================='
  exit 1
fi
echo " VŠECHNY KONTROLY PROŠLY"
echo " Kontrol celkem: $POCET"
echo '=========================================================='
