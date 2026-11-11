#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$project_root"
docker compose config --quiet
docker info > /dev/null
mkdir -p homepage/.local/backups
current_container="$(docker compose ps -q homepage)"
if [[ -n "$current_container" ]]; then
  docker compose exec -T homepage node --input-type=module -e 'import {DatabaseSync,backup} from "node:sqlite"; const db=new DatabaseSync("/app/storage/workbench.sqlite"); await backup(db,"/app/storage/before-homepage-rebuild.sqlite"); db.close();'
  backup_name="homepage/.local/backups/before-rebuild-$(date +%Y%m%d-%H%M%S).sqlite"
  docker compose cp homepage:/app/storage/before-homepage-rebuild.sqlite "$backup_name"
  chmod 600 "$backup_name"
fi
docker compose build homepage
data_volume="$(docker compose config --format json | node -e 'let data=""; process.stdin.on("data",b=>data+=b); process.stdin.on("end",()=>process.stdout.write(JSON.parse(data).volumes["homepage-data"].name));')"
if ! docker volume inspect "$data_volume" > /dev/null 2>&1; then docker volume create "$data_volume"; fi
docker compose up -d --force-recreate --wait --wait-timeout 90 homepage
docker compose exec -T homepage node --input-type=module -e 'const r=await fetch("http://127.0.0.1:4310/healthz");if(!r.ok)process.exit(1);const h=await (await fetch("http://127.0.0.1:4310/")).text();if(!h.includes("数字花园")||h.includes("PERSONAL OPERATING SPACE"))process.exit(1);console.log("Homepage 数字花园已运行，账户与数据卷保持不变。");'
docker compose ps
