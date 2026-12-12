#!/usr/bin/env bash
# La demo local de la QA en un solo comando: base, almacenamiento y correo propios en contenedores,
# la semilla de demostración, un proxy propio y las apps en puertos fijos. Cada ronda toma un lugar
# libre (sus puertos y sus contenedores qa<N>-*), así que no choca con otras sesiones ni con el
# `pnpm dev` de siempre, y no cambia el `.env` del repositorio.
#
# Uso (Git Bash, desde la raíz del repositorio):
#   bash .claude/skills/odentia-qa/tools/entorno.sh up <ronda> [odentia] [web]   levanta y se queda corriendo: va en segundo plano
#   bash .claude/skills/odentia-qa/tools/entorno.sh up <ronda> gestoria          gestorIA, sola (abajo)
#   bash .claude/skills/odentia-qa/tools/entorno.sh esperar <ronda>              espera a que esté listo y dice las direcciones
#   bash .claude/skills/odentia-qa/tools/entorno.sh down <ronda>                 apaga todo y borra sus contenedores
#
# <ronda> es la carpeta de la ronda en ~/odentia-qa (p. ej. 2026-11-25-mesa-agenda). Lo del entorno
# va en su subcarpeta entorno/: el .env (con las claves, por eso fuera del repositorio), los registros
# y las direcciones. Sin sistemas levanta odentia: la API, el panel y la app de la clínica dental.
# `web` suma la web. latidIA y vistIA no se levantan aquí: se revisan por el código común.
# El .env sale de infra/dev/.env de esta copia del repositorio (o de QA_ENV_BASE); los envíos quedan
# siempre simulados (CHANNEL_SENDER_MODE=mock).
#
# `gestoria` levanta el arnés de sus e2e con la demo de Calzados Rosa (`E2E_DEMO=1`): su base y su
# almacenamiento en testcontainers, Rosa (Dueño) y Lucía (Ventas) cada una en su dirección
# (`personas.mjs`), y Sofi y la IA de fotos con el modelo de prueba. Necesita DOCKER_HOST hacia
# Podman (docs/development.md); si no está, prueba el túnel de siempre en 127.0.0.1:23751.
# QA_REPO apunta a otra copia del repositorio (la rama que se prueba) sin mover esta herramienta.
set -uo pipefail

TOOLS=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "${QA_REPO:-$TOOLS/../../../..}" && pwd)
QA=${QA_DIR:-$HOME/odentia-qa}
P=${QA_PODMAN:-podman}
cmd=${1:-}
ronda=${2:-}
if [ -z "$cmd" ] || [ -z "$ronda" ]; then
  sed -n '7,10p' "${BASH_SOURCE[0]}" | sed 's/^# //'
  exit 2
fi
R="$QA/$ronda/entorno"
LUGARES="$QA/entornos"

falla() { echo "entorno: $*" >&2; [ -d "$R" ] && echo "$*" > "$R/fallo"; exit 1; }

# Los puertos de un lugar (10 a 99).
puertos() {
  local b=$1
  PROXY=$((1400 + b)) API=$((3800 + b)) WEB=$((5700 + b)) PANEL=$((5800 + b)) DENTAL=$((5900 + b))
  # La consola del almacenamiento va en 538xx: Windows suele reservar el bloque 56300-57200.
  PG=$((55800 + b)) S3=$((59800 + b)) S3C=$((53800 + b)) SMTP=$((51800 + b)) CORREO=$((58800 + b))
  # gestorIA: el arnés usa de G a G+3 (API, cuenta, web sin persona, Mercado Pago de mentira); después
  # la API del proxy y la web y la cuenta de cada persona.
  G=$((6000 + 10 * b)) GAPI=$((6000 + 10 * b + 4)) GROSA=$((6000 + 10 * b + 5)) GCROSA=$((6000 + 10 * b + 6))
  GLUCIA=$((6000 + 10 * b + 7)) GCLUCIA=$((6000 + 10 * b + 8)) GTIENDA=$((6000 + 10 * b + 9))
  GESTORIA="$G $((G + 1)) $((G + 2)) $((G + 3)) $GAPI $GROSA $GCROSA $GLUCIA $GCLUCIA $GTIENDA"
  TODOS="$PROXY $API $WEB $PANEL $DENTAL $PG $S3 $S3C $SMTP $CORREO $GESTORIA"
}

escuchando() { netstat -ano 2>/dev/null | tr -d '\r' | grep -E "LISTENING" ; }

# Los PID de Windows que escuchan en un puerto.
pids_en() { escuchando | grep -E "[:.]$1[[:space:]]" | awk '{print $NF}' | sort -u; }

# Toma el primer lugar libre: ningún puerto en uso ni reservado por Windows, y sin contenedores.
# Con `solo_gestoria`, mira solo los puertos de gestorIA: Windows a veces reserva el bloque de las
# bases de las clínicas (558xx) y gestorIA no lo usa.
elegir_lugar() {
  local solo=${1:-}
  mkdir -p "$LUGARES"
  local en_uso excluidos inicio b ocupado p
  en_uso=$(escuchando)
  excluidos=$(netsh int ipv4 show excludedportrange protocol=tcp 2>/dev/null | tr -d '\r' | awk '$1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ {print $1, $2}')
  inicio=$(( $(printf '%s' "$ronda" | cksum | cut -d' ' -f1) % 90 ))
  for k in $(seq 0 89); do
    b=$(( (inicio + k) % 90 + 10 ))
    puertos "$b"
    ocupado=0
    local mirar=$TODOS
    [ "$solo" = solo_gestoria ] && mirar=$GESTORIA
    for p in $mirar; do
      if echo "$en_uso" | grep -qE "[:.]$p[[:space:]]"; then ocupado=1; break; fi
      if echo "$excluidos" | awk -v p="$p" '$1 <= p && p <= $2 {f=1} END {exit !f}'; then ocupado=1; break; fi
    done
    [ $ocupado = 1 ] && continue
    $P container exists "qa$b-pg" 2>/dev/null && continue
    mkdir "$LUGARES/$b" 2>/dev/null || continue
    echo "$ronda" > "$LUGARES/$b/ronda"
    LUGAR=$b
    return 0
  done
  return 1
}

# Cambia o agrega una variable en el .env de la ronda, sin interpretar el valor.
pon() {
  awk -v k="$1" -v v="$2" 'BEGIN {h = 0} index($0, k "=") == 1 {print k "=" v; h = 1; next} {print} END {if (!h) print k "=" v}' "$E" > "$E.tmp" && mv "$E.tmp" "$E"
}
quita() { awk -v k="$1" 'index($0, k "=") != 1' "$E" > "$E.tmp" && mv "$E.tmp" "$E"; }
valor() { awk -v k="$1" 'index($0, k "=") == 1 {sub(/^[^=]*=/, ""); gsub(/^"|"$/, ""); print; exit}' "$E"; }

# Exporta el .env sin pasarlo por el shell: un valor con espacios o «<» no se ejecuta.
cargar_env() {
  local linea k v
  while IFS= read -r linea || [ -n "$linea" ]; do
    [[ $linea =~ ^[A-Za-z_][A-Za-z0-9_]*= ]] || continue
    k=${linea%%=*}
    v=${linea#*=}
    if [[ $v =~ ^\"(.*)\"$ ]] || [[ $v =~ ^\'(.*)\'$ ]]; then v=${BASH_REMATCH[1]}; fi
    export "$k=$v"
  done < "$1"
}

codigo() { curl -sk -o /dev/null -w "%{http_code}" --max-time 20 --resolve "$1:$PROXY:127.0.0.1" "https://$1:$PROXY${2:-/}" 2>/dev/null; }

up() {
  local sistemas="${*:-odentia}" s
  if [[ " $sistemas " == *" gestoria "* ]]; then
    [ "$sistemas" = gestoria ] || falla "gestoria se levanta sola: es otro sistema"
    up_gestoria
    return
  fi
  for s in $sistemas; do
    case $s in odentia | web) ;; *) falla "no sé levantar «$s»: solo odentia, web o gestoria" ;; esac
  done
  mkdir -p "$R"
  rm -f "$R/listo" "$R/fallo"
  if [ -f "$R/lugar" ] && [ -d "$LUGARES/$(cat "$R/lugar")" ]; then
    falla "la ronda ya tiene un entorno en el lugar $(cat "$R/lugar"): primero down"
  fi

  # Lo que hace falta antes de empezar.
  $P info >/dev/null 2>&1 || falla "Podman no responde (podman machine start)"
  [ -d "$REPO/node_modules" ] || falla "faltan las dependencias: pnpm install en la raíz"
  [ -f "$HOME/.portless/ca.pem" ] || falla "falta la CA de portless en ~/.portless: corre una vez pnpm dev"
  local libres
  libres=$(powershell.exe -NoProfile -Command '[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB,1)' 2>/dev/null | tr -d '\r')
  echo "memoria libre: ${libres:-?} GB"
  if ! $P image exists localhost/dentalagent-postgres:18.6; then
    echo "construyendo la imagen de la base…"
    $P build -t dentalagent-postgres:18.6 "$REPO/infra/dev/postgres" > "$R/imagen.log" 2>&1 || falla "no se pudo construir la imagen de la base ($R/imagen.log)"
  fi

  elegir_lugar || falla "no hay un lugar libre"
  local b=$LUGAR
  puertos "$b"
  echo "$b" > "$R/lugar"
  cat /proc/$$/winpid > "$R/pid" 2>/dev/null || echo $$ > "$R/pid"
  echo "lugar $b: proxy $PROXY, API $API, panel $PANEL, clínica $DENTAL, web $WEB, base $PG"

  # El .env de la ronda.
  E="$R/.env"
  local base=${QA_ENV_BASE:-$REPO/infra/dev/.env}
  if [ -f "$base" ]; then cp "$base" "$E"; else
    cp "$REPO/infra/dev/.env.example" "$E"
    echo "aviso: sin infra/dev/.env; uso .env.example (modelo de prueba, sin claves)"
  fi
  sed -i 's/\r$//' "$E"
  local H=":$PROXY" pgdb pgu pgp pgapp s3k s3s b1 b2
  pgdb=$(valor POSTGRES_DB); pgdb=${pgdb:-dentalagent}
  pgu=$(valor POSTGRES_USER); pgu=${pgu:-dentalagent}
  pgp=$(valor POSTGRES_PASSWORD); pgp=${pgp:-dentalagent}
  pgapp=$(valor POSTGRES_APP_PASSWORD); pgapp=${pgapp:-dentalagent_app}
  s3k=$(valor S3_ACCESS_KEY); s3k=${s3k:-minioadmin}
  s3s=$(valor S3_SECRET_KEY); s3s=${s3s:-minioadmin}
  b1=$(valor S3_BUCKET); b1=${b1:-dentalagent-dev}
  b2=$(valor S3_ATTACHMENTS_BUCKET); b2=${b2:-dentalagent-attachments}
  pon POSTGRES_PORT "$PG"
  pon DATABASE_URL "postgres://$pgu:$pgp@127.0.0.1:$PG/$pgdb"
  pon APP_DATABASE_URL "postgres://dentalagent_app:$pgapp@127.0.0.1:$PG/$pgdb"
  pon BETTER_AUTH_URL "https://api.odentia.localhost$H"
  pon WEB_URL "https://app.odentia.localhost$H"
  pon ADMIN_URL "https://admin.odentia.localhost$H"
  pon COOKIE_DOMAIN "odentia.localhost"
  # Las clínicas de la demo van con su nombre además del comodín, como en las rondas anteriores.
  local origenes="https://odentia.localhost$H,https://app.odentia.localhost$H,https://api.odentia.localhost$H,https://admin.odentia.localhost$H,https://www.odentia.localhost$H,https://*.odentia.localhost$H" o
  for o in dental-smile clinica-norte seed-dental-sonrisa-lince bocas-felices-demo orto-lima-demo; do origenes="$origenes,https://$o.odentia.localhost$H"; done
  pon TRUSTED_ORIGINS "$origenes"
  pon SMTP_HOST 127.0.0.1
  pon SMTP_PORT "$SMTP"
  pon MAILPIT_SMTP_PORT "$SMTP"
  pon MAILPIT_HTTP_PORT "$CORREO"
  pon S3_API_PORT "$S3"
  pon S3_CONSOLE_PORT "$S3C"
  pon S3_ENDPOINT "http://127.0.0.1:$S3"
  pon S3_PUBLIC_URL "http://127.0.0.1:$S3/$b1"
  pon VITE_API_URL "https://api.odentia.localhost$H"
  pon VITE_BASE_DOMAIN "odentia.localhost"
  pon VITE_BASE_PORT "$PROXY"
  pon CHANNEL_SENDER_MODE mock
  for o in MEDICAL_DOMAIN OPTICAL_DOMAIN VITE_DENTAL_DOMAIN VITE_MEDICAL_DOMAIN VITE_OPTICAL_DOMAIN PORTLESS_PORT PORTLESS_STATE_DIR; do quita "$o"; done
  local llm
  llm=$(valor LLM_MODEL)
  if [ "$llm" = fake ] || [ -z "$(valor LLM_OPENAI_API_KEY)" ]; then echo "modelo: de prueba (la Ayuda, Sofi, Clío y Argos no cuentan)"; else echo "modelo: real"; fi

  # Base, almacenamiento y correo.
  echo "contenedores…"
  $P network create "qa$b-net" >/dev/null 2>&1
  $P run -d --name "qa$b-pg" -p "127.0.0.1:$PG:5432" \
    -e POSTGRES_DB="$pgdb" -e POSTGRES_USER="$pgu" -e POSTGRES_PASSWORD="$pgp" -e POSTGRES_APP_PASSWORD="$pgapp" \
    -v "qa$b-pgdata:/var/lib/postgresql" \
    localhost/dentalagent-postgres:18.6 postgres -c shared_preload_libraries=pg_cron -c cron.database_name="$pgdb" >/dev/null \
    || falla "no arrancó la base"
  $P run -d --name "qa$b-s3" --network "qa$b-net" --network-alias storage -p "127.0.0.1:$S3:9000" -p "127.0.0.1:$S3C:9001" \
    -e RUSTFS_ACCESS_KEY="$s3k" -e RUSTFS_SECRET_KEY="$s3s" -v "qa$b-s3data:/data" docker.io/rustfs/rustfs:1.0.1 >/dev/null \
    || falla "no arrancó el almacenamiento"
  $P run -d --name "qa$b-mail" -p "127.0.0.1:$SMTP:1025" -p "127.0.0.1:$CORREO:8025" docker.io/axllent/mailpit:latest >/dev/null \
    || falla "no arrancó el correo"
  local i ok=0
  for i in $(seq 1 90); do $P exec "qa$b-pg" pg_isready -h 127.0.0.1 -U "$pgu" -d "$pgdb" >/dev/null 2>&1 && { ok=1; break; }; sleep 1; done
  [ $ok = 1 ] || falla "la base no respondió en 90 s"
  ok=0
  for i in $(seq 1 60); do curl -fsS "http://127.0.0.1:$S3/health" >/dev/null 2>&1 && { ok=1; break; }; sleep 1; done
  [ $ok = 1 ] || falla "el almacenamiento no respondió en 60 s"
  MSYS_NO_PATHCONV=1 $P run --rm --network "qa$b-net" -e AWS_ACCESS_KEY_ID="$s3k" -e AWS_SECRET_ACCESS_KEY="$s3s" \
    -e AWS_DEFAULT_REGION=us-east-1 -e AWS_ENDPOINT_URL=http://storage:9000 -e S3_BUCKET="$b1" -e S3_ATTACHMENTS_BUCKET="$b2" \
    -v "$(cygpath -w "$REPO/infra/dev/storage-init.sh"):/storage-init.sh:ro" --entrypoint /bin/sh \
    docker.io/amazon/aws-cli:2.37.9 /storage-init.sh > "$R/almacenamiento.log" 2>&1 || falla "no se crearon los buckets ($R/almacenamiento.log)"

  # La semilla de demostración.
  echo "semilla…"
  cargar_env "$E"
  (
    cd "$REPO" || exit 1
    pnpm --filter @clinics/db migrate || { sleep 10; pnpm --filter @clinics/db migrate; } || exit 1
    pnpm --filter @clinics/db seed:diagnoses && pnpm --filter @clinics/db seed:procedures && pnpm --filter @clinics/services seed:dev
  ) > "$R/semilla.log" 2>&1 || falla "la semilla falló ($R/semilla.log)"

  # El proxy propio, con la CA de siempre para que el navegador confíe.
  mkdir -p "$R/portless"
  cp "$HOME/.portless/ca.pem" "$HOME/.portless/ca-key.pem" "$R/portless/"
  for o in ca.trusted ca-openssl.cnf; do [ -f "$HOME/.portless/$o" ] && cp "$HOME/.portless/$o" "$R/portless/"; done
  {
    echo "["
    echo " { \"hostname\": \"api.odentia.localhost\", \"port\": $API, \"pid\": 0 },"
    echo " { \"hostname\": \"app.odentia.localhost\", \"port\": $PANEL, \"pid\": 0 },"
    echo " { \"hostname\": \"www.odentia.localhost\", \"port\": $WEB, \"pid\": 0 },"
    echo " { \"hostname\": \"odentia.localhost\", \"port\": $DENTAL, \"pid\": 0 }"
    echo "]"
  } > "$R/portless/routes.json"
  (
    PORTLESS_STATE_DIR="$(cygpath -w "$R/portless")" PORTLESS_PORT=$PROXY PORTLESS_HTTP_REDIRECT=0 PORTLESS_SYNC_HOSTS=0 PORTLESS_WILDCARD=1 \
      exec node "$REPO/node_modules/portless/dist/cli.js" proxy start --foreground
  ) > "$R/proxy.log" 2>&1 &

  # Lo que vite regenera al arrancar: down deja como estaba lo que estaba limpio.
  git -C "$REPO" ls-files -- '*routeTree.gen.ts' | while read -r f; do
    [ -z "$(git -C "$REPO" status --porcelain -- "$f")" ] && echo "$f"
  done > "$R/arboles-limpios"

  # Las apps.
  echo "apps…"
  export NODE_OPTIONS="--use-system-ca --require $(cygpath -w "$TOOLS/localhost-dns.cjs")"
  (cd "$REPO/clinics/apps/api" && PORT=$API exec npx tsx watch src/index.ts) > "$R/api.log" 2>&1 &
  if [[ " $sistemas " == *" odentia "* ]]; then
    (cd "$REPO/clinics/apps/panel" && PORT=$PANEL exec npx vite dev --port "$PANEL" --strictPort) > "$R/panel.log" 2>&1 &
    (cd "$REPO/clinics/apps/dental-clinic" && PORT=$DENTAL exec npx vite dev --port "$DENTAL" --strictPort) > "$R/clinica.log" 2>&1 &
  fi
  if [[ " $sistemas " == *" web "* ]]; then
    (cd "$REPO/clinics/apps/web" && PORT=$WEB exec npx astro dev --port "$WEB") > "$R/web.log" 2>&1 &
  fi

  # Listo cuando cada parte responde por el proxy (la primera carga de vite tarda).
  local pruebas="api.odentia.localhost/health"
  [[ " $sistemas " == *" odentia "* ]] && pruebas="$pruebas app.odentia.localhost/ dental-smile.odentia.localhost/"
  [[ " $sistemas " == *" web "* ]] && pruebas="$pruebas www.odentia.localhost/"
  local t pendiente c host ruta
  for t in $(seq 1 100); do
    pendiente=""
    for t2 in $pruebas; do
      host=${t2%%/*}; ruta=/${t2#*/}
      c=$(codigo "$host" "$ruta")
      case $c in 2* | 3*) ;; *) pendiente="$pendiente $host($c)" ;; esac
    done
    [ -z "$pendiente" ] && break
    sleep 3
  done
  if [ -n "$pendiente" ]; then
    falla "no respondieron:$pendiente (registros en $R)"
  fi
  {
    echo "lugar: $b"
    echo "API: https://api.odentia.localhost$H"
    [[ " $sistemas " == *" odentia "* ]] && echo "panel (entrar): https://app.odentia.localhost$H" && echo "Dental Smile: https://dental-smile.odentia.localhost$H"
    [[ " $sistemas " == *" web "* ]] && echo "web: https://www.odentia.localhost$H"
    echo "correos: http://127.0.0.1:$CORREO"
    grep -m1 -o "credenciales[^\"]*" "$R/semilla.log" || echo "cuentas: docs/development.md (contraseña Demo1234)"
    echo "apagar: bash .claude/skills/odentia-qa/tools/entorno.sh down $ronda"
  } > "$R/listo"
  echo "LISTO"
  cat "$R/listo"
  wait
}

# gestorIA: el arnés de sus e2e con la demo, una web por persona y el proxy que fija la persona.
up_gestoria() {
  mkdir -p "$R"
  rm -f "$R/listo" "$R/fallo"
  if [ -f "$R/lugar" ] && [ -d "$LUGARES/$(cat "$R/lugar")" ]; then
    falla "la ronda ya tiene un entorno en el lugar $(cat "$R/lugar"): primero down"
  fi
  local E2E="$REPO/gestoria/e2e"
  [ -d "$E2E/node_modules" ] || falla "faltan las dependencias: pnpm install en la raíz"
  grep -q "E2E_DEMO" "$E2E/server.ts" || falla "el arnés de esta copia no trae la demo de Calzados Rosa (E2E_DEMO)"
  local dh=${DOCKER_HOST:-}
  if [ -z "$dh" ] && curl -fsS --max-time 3 http://127.0.0.1:23751/_ping >/dev/null 2>&1; then dh=tcp://127.0.0.1:23751; fi
  [ -n "$dh" ] || falla "los e2e de gestorIA necesitan DOCKER_HOST hacia Podman (docs/development.md, pruebas en Windows)"
  local PR="$P --url $dh"
  $PR info >/dev/null 2>&1 || falla "Podman no responde en $dh"
  local libres
  libres=$(powershell.exe -NoProfile -Command '[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB,1)' 2>/dev/null | tr -d '\r')
  echo "memoria libre: ${libres:-?} GB"

  elegir_lugar solo_gestoria || falla "no hay un lugar libre"
  local b=$LUGAR
  puertos "$b"
  # Una copia sin GESTORIA_E2E_PUERTO tiene el arnés fijo en 4710–4713: solo si están libres.
  if ! grep -q "GESTORIA_E2E_PUERTO" "$E2E/environment.ts"; then
    local p
    for p in 4710 4711 4712 4713; do
      [ -z "$(pids_en "$p")" ] || { rm -rf "$LUGARES/$b"; falla "el arnés de esta copia usa 4710–4713 fijos y otra sesión tiene el $p"; }
    done
    G=4710
  fi
  echo "$b" > "$R/lugar"
  echo gestoria > "$R/sistemas"
  cat /proc/$$/winpid > "$R/pid" 2>/dev/null || echo $$ > "$R/pid"
  echo "lugar $b: arnés $G, API $GAPI, Rosa $GROSA, Lucía $GLUCIA, tienda en línea $GTIENDA"

  # El arnés anota sus contenedores para que down borre solo los suyos.
  (
    cd "$E2E" || exit 1
    E2E_DEMO=1 GESTORIA_E2E_PUERTO=$G DOCKER_HOST=$dh TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/run/podman/podman.sock \
      TESTCONTAINERS_RYUK_DISABLED=true MSYS2_ENV_CONV_EXCL=TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE \
      exec node --import tsx server.ts
  ) > "$R/arnes.log" 2>&1 &
  local arnes=$! t
  echo "$G" > "$R/arnes-puerto"
  for t in $(seq 1 120); do
    grep -q "gestoria-e2e: listo" "$R/arnes.log" 2>/dev/null && break
    kill -0 "$arnes" 2>/dev/null || falla "el arnés se detuvo al arrancar ($R/arnes.log)"
    sleep 3
  done
  grep -q "gestoria-e2e: listo" "$R/arnes.log" || falla "el arnés no estuvo listo en 6 min ($R/arnes.log)"

  local pg
  pg=$(gestoria_container_ids postgres)
  [ -n "$pg" ] || falla "el arnés no indicó su base ($R/arnes.log)"

  # Lucía atiende la tienda de ejemplo como Ventas, y los productos con sus ids (los genera la semilla).
  local tienda
  tienda=$(grep -oE 'DEMO_STORE_ID = "[0-9a-f-]+"' "$REPO/gestoria/apps/api/src/seed.ts" | grep -oE '[0-9a-f-]{36}')
  $PR exec "$pg" psql -U postgres -d gestoria -qtAc \
    "insert into store_member (store_id, user_id, role, added_by) values ('$tienda', 'e2e-lucia', 'sales', 'e2e-rosa') on conflict do nothing" \
    >/dev/null 2>&1 || falla "no pude sumar a Lucía a la tienda de ejemplo"
  $PR exec "$pg" psql -U postgres -d gestoria -qtAc \
    "select name || ': ' || id from product where store_id = '$tienda' order by name" > "$R/productos" 2>/dev/null

  # Una web por persona, armada como en producción, y el proxy que fija la persona. Es TanStack Start
  # en modo SPA (ADR 0258): `vite preview` sirve solo lo que se publica, como Cloudflare
  # (`gestoria/apps/app/preview-as-files.ts`). La carpeta va por
  # `GESTORIA_APP_CLIENT_DIR`, nunca por `--outDir` (`gestoria/apps/app/vite.config.ts`).
  echo "armando la web (dos veces: Rosa y Lucía)…"
  local w persona puertos_persona
  for persona in rosa:$GCROSA lucia:$GCLUCIA; do
    (cd "$REPO/gestoria/apps/app" && VITE_API_URL="http://127.0.0.1:$GAPI" VITE_ACCOUNT_URL="http://127.0.0.1:${persona#*:}" \
      GESTORIA_APP_CLIENT_DIR="$(cygpath -m "$R/web-${persona%%:*}")" npx vite build --emptyOutDir) > "$R/web-${persona%%:*}.log" 2>&1 \
      || falla "no se armó la web de ${persona%%:*} ($R/web-${persona%%:*}.log)"
  done
  for w in rosa:$GROSA lucia:$GLUCIA; do
    (cd "$REPO/gestoria/apps/app" && GESTORIA_APP_CLIENT_DIR="$(cygpath -m "$R/web-${w%%:*}")" exec npx vite preview --host 127.0.0.1 --port "${w#*:}" --strictPort) \
      > "$R/preview-${w%%:*}.log" 2>&1 &
  done
  # La tienda en línea (apps/storefront), como la ve la clienta: entra por <link>.localhost y
  # habla con la API del arnés, sin persona.
  local link
  link=$($PR exec "$pg" psql -U postgres -d gestoria -qtAc \
    "select name from store_link where store_id = '$tienda' and current" 2>/dev/null | tr -d '\r' | head -1)
  [ -n "$link" ] || falla "la tienda de ejemplo no tiene link (seed-brand.ts)"
  (cd "$REPO/gestoria/apps/storefront" && GESTORIA_API_URL="http://127.0.0.1:$G" \
    exec npx astro dev --host 127.0.0.1 --port "$GTIENDA") > "$R/tienda.log" 2>&1 &
  node "$TOOLS/personas.mjs" "$G" "$((G + 1))" "$((G + 2))" "$GAPI" "rosa:$GROSA:$GCROSA" "lucia:$GLUCIA:$GCLUCIA" > "$R/personas.log" 2>&1 &
  local pendiente u
  for t in $(seq 1 60); do
    pendiente=""
    for u in "$GAPI/health" "$GROSA/" "$GLUCIA/"; do
      # Como un navegador: la web solo devuelve la app a lo que se abre como página (`preview-as-files.ts`).
      case $(curl -s -o /dev/null -w "%{http_code}" --max-time 5 -H "Accept: text/html" "http://127.0.0.1:$u") in 2* | 3*) ;; *) pendiente="$pendiente $u" ;; esac
    done
    # La tienda responde solo por el nombre de la tienda: en 127.0.0.1 a secas da 404.
    case $(curl -s -o /dev/null -w "%{http_code}" --max-time 20 --resolve "$link.localhost:$GTIENDA:127.0.0.1" "http://$link.localhost:$GTIENDA/") in 2* | 3*) ;; *) pendiente="$pendiente tienda:$GTIENDA" ;; esac
    [ -z "$pendiente" ] && break
    sleep 2
  done
  [ -z "$pendiente" ] || falla "no respondieron:$pendiente (registros en $R)"
  {
    echo "lugar: $b"
    echo "Rosa (Dueño): http://127.0.0.1:$GROSA/tiendas/$tienda"
    echo "Lucía (Ventas): http://127.0.0.1:$GLUCIA/tiendas/$tienda"
    echo "API (por el proxy): http://127.0.0.1:$GAPI"
    echo "Tienda en línea (la clienta, sin cuenta): http://$link.localhost:$GTIENDA"
    echo "cada dirección es siempre la misma persona: no usar /__como, «Cerrar sesión» ni la entrada con correo"
    echo "un enlace que la app arme con :$((G + 2)) es la web sin persona: cambiarlo por :$GROSA"
    echo "Sofi, la IA de fotos y la Ayuda con el modelo de prueba (la Ayuda solo contesta una pregunta exacta de su guía)"
    echo "productos de la tienda de ejemplo:"
    sed 's/^/  /' "$R/productos"
    echo "apagar: bash .claude/skills/odentia-qa/tools/entorno.sh down $ronda"
  } > "$R/listo"
  echo "LISTO"
  cat "$R/listo"
  wait
}

esperar() {
  local i
  for i in $(seq 1 300); do
    if [ -f "$R/listo" ]; then cat "$R/listo"; return 0; fi
    if [ -f "$R/fallo" ]; then echo "falló: $(cat "$R/fallo")"; return 1; fi
    sleep 3
  done
  echo "sigue sin estar listo tras 15 min: mira los registros en $R"
  return 1
}

gestoria_container_ids() {
  local service=$1
  sed -nE "s/^gestoria-e2e: $service ([a-f0-9]{64})\r?$/\1/p" "$R/arnes.log" 2>/dev/null
}

down() {
  [ -f "$R/lugar" ] || { echo "la ronda no tiene entorno"; return 0; }
  local b p pid
  b=$(cat "$R/lugar")
  puertos "$b"
  if [ -f "$R/pid" ]; then taskkill //T //F //PID "$(cat "$R/pid")" >/dev/null 2>&1; fi
  local arnes_puertos=""
  if [ -f "$R/arnes-puerto" ]; then
    arnes_puertos="$(cat "$R/arnes-puerto") $(( $(cat "$R/arnes-puerto") + 1 )) $(( $(cat "$R/arnes-puerto") + 2 )) $(( $(cat "$R/arnes-puerto") + 3 ))"
  fi
  for p in $PROXY $API $WEB $PANEL $DENTAL $GESTORIA $arnes_puertos; do
    for pid in $(pids_en "$p"); do [ "$pid" != 0 ] && taskkill //T //F //PID "$pid" >/dev/null 2>&1; done
  done
  if [ "$(cat "$R/sistemas" 2>/dev/null)" = gestoria ]; then
    local dh=${DOCKER_HOST:-tcp://127.0.0.1:23751} service id
    for service in postgres rustfs; do
      id=$(gestoria_container_ids "$service")
      [ -n "$id" ] && $P --url "$dh" rm -f -v "$id" >/dev/null 2>&1
    done
  else
    $P rm -f -v "qa$b-pg" "qa$b-s3" "qa$b-mail" >/dev/null 2>&1
    $P volume rm "qa$b-pgdata" "qa$b-s3data" >/dev/null 2>&1
    $P network rm "qa$b-net" >/dev/null 2>&1
  fi
  if [ -f "$R/arboles-limpios" ]; then
    # Vite los vuelve a escribir aunque queden iguales: git los ve cambiados igual.
    while read -r f; do [ -n "$(git -C "$REPO" status --porcelain -- "$f")" ] && git -C "$REPO" checkout -- "$f"; done < "$R/arboles-limpios"
  fi
  rm -rf "$LUGARES/$b"
  rm -f "$R/lugar" "$R/pid" "$R/listo" "$R/fallo" "$R/arnes-puerto" "$R/sistemas"
  local quedan=""
  for p in $TODOS; do [ -n "$(pids_en "$p")" ] && quedan="$quedan $p"; done
  local cont
  cont=$($P ps -a --format '{{.Names}}' 2>/dev/null | grep -c "^qa$b-")
  echo "apagado el lugar $b: puertos que siguen en uso:${quedan:- ninguno}; contenedores que quedan: $cont"
}

case $cmd in
  up) shift 2; up "$@" ;;
  esperar) esperar ;;
  down) down ;;
  *) sed -n '7,10p' "${BASH_SOURCE[0]}" | sed 's/^# //'; exit 2 ;;
esac
