/**
 * RF-021 — Guards de backup/restore local. Testes unitários dos guards:
 * NÃO roda pg_dump/psql contra banco real — só valida DSN/args/confirmação.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseLocalDsn,
  assertRestoreConfirmed,
  pgDumpArgs,
  pgRestoreArgs,
  buildToolEnv,
} from '../../../scripts/backup-local.mjs';

const LOCAL = 'postgres://erp:secret@127.0.0.1:55432/erp_dev';

describe('parseLocalDsn', () => {
  it('aceita DSN localhost e NÃO expõe a senha (vai por env PGPASSWORD)', () => {
    const parsed = parseLocalDsn(LOCAL);
    expect(parsed).toMatchObject({ host: '127.0.0.1', port: '55432', user: 'erp', database: 'erp_dev' });
    expect(parsed.env.PGPASSWORD).toBe('secret');
    expect(JSON.stringify(parsed)).not.toContain('postgres://');
  });

  it('aceita localhost sem porta (default 5432) e sem senha', () => {
    const parsed = parseLocalDsn('postgresql://erp@localhost/erp');
    expect(parsed).toMatchObject({ host: 'localhost', port: '5432', database: 'erp' });
    expect(parsed.env).toEqual({});
  });

  it('recusa host remoto (regra LOCAL ONLY)', () => {
    for (const host of ['db.example.com', '31.97.159.123', '10.0.0.19']) {
      expect(() => parseLocalDsn(`postgres://u:p@${host}/db`)).toThrow(/não-local/);
    }
  });

  it('recusa protocolo não-postgres', () => {
    expect(() => parseLocalDsn('mysql://u:p@localhost/db')).toThrow(/protocolo/);
  });

  it('recusa DSN malformado e DSN sem database', () => {
    expect(() => parseLocalDsn('nao-e-url')).toThrow(/inválido/);
    expect(() => parseLocalDsn('postgres://u:p@localhost/')).toThrow(/database/);
  });
});

describe('assertRestoreConfirmed', () => {
  it('exige --confirm-restore', () => {
    expect(() => assertRestoreConfirmed(['node', 'restore-local.mjs', LOCAL, 'f.dump']))
      .toThrow(/--confirm-restore/);
    expect(() =>
      assertRestoreConfirmed(['node', 'restore-local.mjs', LOCAL, 'f.dump', '--confirm-restore']),
    ).not.toThrow();
  });
});

describe('args dos binários (spawn sem shell)', () => {
  it('pg_dumpArgs: array plana, sem shell interp, com arquivo de saída', () => {
    const args = pgDumpArgs(parseLocalDsn(LOCAL), '/tmp/erp.dump');
    expect(Array.isArray(args)).toBe(true);
    expect(args).toContain('--format');
    expect(args).toContain('custom');
    expect(args.join(' ')).not.toContain('secret'); // senha nunca em argv
  });

  it('pgRestoreArgs: sempre --clean --if-exists', () => {
    const args = pgRestoreArgs(parseLocalDsn(LOCAL), '/tmp/erp.dump');
    expect(args).toContain('--clean');
    expect(args).toContain('--if-exists');
  });
});

describe('buildToolEnv (review r1: override libpq bloqueado)', () => {
  it('herda apenas allowlist (PATH/HOME/etc), NUNCA PGHOST/PGSERVICE/PGPASSFILE', () => {
    process.env.PGHOST = 'attacker.example.com';
    process.env.PGSERVICE = 'malicious';
    process.env.PGPASSFILE = '/tmp/stolen-passfile';
    try {
      const env = buildToolEnv({ PGPASSWORD: 'dev' });
      expect(env).not.toHaveProperty('PGHOST');
      expect(env).not.toHaveProperty('PGSERVICE');
      expect(env).not.toHaveProperty('PGPASSFILE');
      expect(env.PGPASSWORD).toBe('dev');
      expect(env.PATH).toBeDefined();
    } finally {
      delete process.env.PGHOST;
      delete process.env.PGSERVICE;
      delete process.env.PGPASSFILE;
    }
  });
});

describe('backup-local CLI: dump sai 600 (F4-04)', () => {
  const script = fileURLToPath(new URL('../../../scripts/backup-local.mjs', import.meta.url));
  const run = (dir: string, out: string) => {
    // pg_dump falso: grava no --file e registra o modo visto no momento da escrita.
    const bin = join(dir, 'bin');
    const fake = join(bin, 'pg_dump');
    spawnSync('mkdir', ['-p', bin]);
    writeFileSync(
      fake,
      '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = "--file" ] && f="$2"; shift; done\nstat -c %a "$f" > "$f.seen"\necho dados-pessoais >> "$f"\n',
      { mode: 0o755 },
    );
    return spawnSync('node', [script, 'postgres://u@127.0.0.1/db', out], {
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir },
      encoding: 'utf8',
    });
  };
  const mode = (f: string) => (statSync(f).mode & 0o777).toString(8);

  it('arquivo novo: 600 mesmo com umask 000, já 600 quando o pg_dump escreve', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bk-'));
    try {
      const out = join(dir, 'new.dump');
      const prev = process.umask(0);
      try {
        const res = run(dir, out);
        expect(res.status).toBe(0);
      } finally {
        process.umask(prev);
      }
      expect(mode(out)).toBe('600');
      expect(spawnSync('cat', [`${out}.seen`], { encoding: 'utf8' }).stdout.trim()).toBe('600');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('arquivo existente 664: vira 600 antes do pg_dump escrever', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bk-'));
    try {
      const out = join(dir, 'old.dump');
      writeFileSync(out, 'antigo');
      chmodSync(out, 0o664);
      const res = run(dir, out);
      expect(res.status).toBe(0);
      expect(mode(out)).toBe('600');
      expect(spawnSync('cat', [`${out}.seen`], { encoding: 'utf8' }).stdout.trim()).toBe('600');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('DSN remoto continua recusado e não cria o arquivo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bk-'));
    try {
      const out = join(dir, 'x.dump');
      const res = spawnSync('node', [script, 'postgres://u@db.example.com/db', out], { encoding: 'utf8' });
      expect(res.status).toBe(1);
      expect(() => statSync(out)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
