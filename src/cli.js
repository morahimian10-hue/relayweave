import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { invokeProvider } from './adapters/index.js';
import { createRelayServer } from './server.js';
import { RelayStore } from './storage.js';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eq = body.indexOf('=');
      if (eq !== -1) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[body] = next;
          i += 1;
        } else {
          flags[body] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function defaultDataDir(flags) {
  if (typeof flags['data-dir'] === 'string') return resolve(flags['data-dir']);
  if (process.env.RELAYWEAVE_DATA_DIR) return resolve(process.env.RELAYWEAVE_DATA_DIR);
  return join(homedir(), '.relayweave');
}

function printHelp() {
  console.log(`RelayWeave — Local-first multi-provider LLM routing gateway (Node.js 22+)

Usage:
  relayweave start [--port 8787] [--host 127.0.0.1] [--data-dir ~/.relayweave]
  relayweave demo  [--port 8787] [--data-dir ~/.relayweave-demo]
  relayweave init  [--data-dir ~/.relayweave] [--with-demo]
  relayweave status [--url http://127.0.0.1:8787]
  relayweave doctor [--data-dir ~/.relayweave]
  relayweave key create [label] [--data-dir ~/.relayweave]
  relayweave key list           [--data-dir ~/.relayweave]
  relayweave key revoke <id>    [--data-dir ~/.relayweave]
  relayweave provider list      [--data-dir ~/.relayweave]
  relayweave provider add --name <n> --adapter <a> --base-url <u> --models <m1,m2> [--api-key <k>]
  relayweave provider remove <id>
  relayweave provider test <id>
`);
}

async function startServer({ dataDir, host, port, seedDemo = false }) {
  const store = new RelayStore(dataDir);
  if (seedDemo) {
    const seeded = store.seedDemoProviders();
    if (seeded.length > 0) {
      console.log(`Seeded ${seeded.length} local mock demo providers (no API keys required).`);
    }
  }

  const adminToken = process.env.RELAYWEAVE_ADMIN_TOKEN || null;
  const allowRemoteAdmin = host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && Boolean(adminToken);
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && !adminToken) {
    console.warn(
      'Warning: Binding outside localhost without RELAYWEAVE_ADMIN_TOKEN leaves /api/* restricted to loopback clients.',
    );
  }

  const server = createRelayServer(store, { adminToken, allowRemoteAdmin });
  await new Promise((resolveStart, rejectStart) => {
    server.once('error', rejectStart);
    server.listen(port, host, resolveStart);
  });

  const addr = server.address();
  const actualUrl = `http://${host}:${addr.port}`;
  console.log(`\nRelayWeave v0.2.0 listening at ${actualUrl}`);
  console.log(`  Dashboard:       ${actualUrl}/`);
  console.log(`  OpenAI endpoint: ${actualUrl}/v1/chat/completions`);
  console.log(`  Anthropic API:   ${actualUrl}/v1/messages`);
  console.log(`  Ollama shim:     ${actualUrl}/api/chat`);
  console.log(`  Metrics (Prom):  ${actualUrl}/metrics`);
  console.log(`  Data directory:  ${dataDir}\n`);

  const shutdown = () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

export async function runCli(argv = process.argv.slice(2)) {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0] || 'help';

  if (cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  if (cmd === 'start' || cmd === 'demo') {
    const port = Number(flags.port || process.env.RELAYWEAVE_PORT || 8787);
    const host = String(flags.host || process.env.RELAYWEAVE_HOST || '127.0.0.1');
    const dataDir =
      cmd === 'demo' && !flags['data-dir']
        ? join(homedir(), '.relayweave-demo')
        : defaultDataDir(flags);
    await startServer({ dataDir, host, port, seedDemo: cmd === 'demo' });
    return;
  }

  if (cmd === 'init') {
    const dataDir = defaultDataDir(flags);
    const store = new RelayStore(dataDir);
    if (flags['with-demo']) store.seedDemoProviders();
    const key = store.createGatewayKey('Initial CLI Key');
    console.log(`Initialized RelayWeave vault in ${dataDir}`);
    console.log(`Master key source: ${store.masterKeySource}`);
    console.log(`Gateway API key (shown once): ${key.apiKey}`);
    store.close();
    return;
  }

  if (cmd === 'status') {
    const url = String(flags.url || 'http://127.0.0.1:8787').replace(/\/+$/, '');
    const res = await fetch(`${url}/health`);
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (cmd === 'doctor') {
    const dataDir = defaultDataDir(flags);
    const major = Number(process.versions.node.split('.')[0]);
    const checks = [];
    checks.push({ name: 'Node.js >= 22.5', ok: major >= 22, detail: process.version });
    let sqliteOk = false;
    try {
      await import('node:sqlite');
      sqliteOk = true;
    } catch {
      sqliteOk = false;
    }
    checks.push({ name: 'Built-in node:sqlite', ok: sqliteOk, detail: sqliteOk ? 'available' : 'missing' });
    mkdirSync(dataDir, { recursive: true });
    checks.push({ name: 'Data directory', ok: existsSync(dataDir), detail: dataDir });
    const keyExists = existsSync(join(dataDir, 'master.key')) || Boolean(process.env.RELAYWEAVE_MASTER_KEY);
    checks.push({
      name: 'Master key configured',
      ok: true,
      detail: keyExists ? 'present' : 'will be generated on first start',
    });
    for (const c of checks) {
      console.log(`[${c.ok ? 'OK' : 'FAIL'}] ${c.name}: ${c.detail}`);
    }
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
    return;
  }

  if (cmd === 'key') {
    const sub = positionals[1] || 'list';
    const store = new RelayStore(defaultDataDir(flags));
    if (sub === 'create') {
      const label = positionals.slice(2).join(' ') || 'CLI Key';
      const created = store.createGatewayKey(label);
      console.log(`Created key ${created.id} (${created.label})`);
      console.log(`API key (save now — shown once): ${created.apiKey}`);
    } else if (sub === 'list') {
      const keys = store.listGatewayKeys();
      if (keys.length === 0) console.log('No gateway keys yet.');
      for (const k of keys) {
        console.log(`${k.id}  ${k.revoked ? '[REVOKED]' : '[ACTIVE] '}  ${k.keyPrefix}  ${k.label}`);
      }
    } else if (sub === 'revoke') {
      const ok = store.revokeGatewayKey(positionals[2]);
      console.log(ok ? `Revoked ${positionals[2]}` : 'Key not found.');
    } else {
      throw new Error(`Unknown key subcommand: ${sub}`);
    }
    store.close();
    return;
  }

  if (cmd === 'provider') {
    const sub = positionals[1] || 'list';
    const store = new RelayStore(defaultDataDir(flags));
    if (sub === 'list') {
      const list = store.listProviders();
      if (list.length === 0) console.log('No providers configured.');
      for (const p of list) {
        console.log(
          `${p.id}  [${p.enabled ? 'ON ' : 'OFF'}]  ${p.adapter.padEnd(17)}  prio=${p.priority}  models=${p.models.join(',')}  key=${p.keyPreview || 'none'}`,
        );
      }
    } else if (sub === 'add') {
      const created = store.createProvider({
        name: flags.name,
        adapter: flags.adapter || 'openai-compatible',
        baseUrl: flags['base-url'],
        apiKey: flags['api-key'] || process.env.RELAYWEAVE_PROVIDER_KEY || '',
        models: flags.models,
        priority: flags.priority ? Number(flags.priority) : 100,
        qualityScore: flags.quality ? Number(flags.quality) : 75,
        costPer1M: flags.cost ? Number(flags.cost) : 0,
      });
      console.log(`Added provider ${created.id} (${created.name}) with key ${created.keyPreview || 'none'}`);
    } else if (sub === 'remove') {
      const ok = store.deleteProvider(positionals[2]);
      console.log(ok ? `Removed ${positionals[2]}` : 'Provider not found.');
    } else if (sub === 'test') {
      const provider = store.getProvider(positionals[2], { includeSecret: true });
      if (!provider) throw new Error('Provider not found.');
      const t0 = Date.now();
      const res = await invokeProvider(provider, provider.models[0], {
        model: provider.models[0],
        messages: [{ role: 'user', content: 'Respond with OK.' }],
        maxTokens: 16,
        stream: false,
      });
      console.log(`OK (${Date.now() - t0}ms): ${res.content}`);
    } else {
      throw new Error(`Unknown provider subcommand: ${sub}`);
    }
    store.close();
    return;
  }

  throw new Error(`Unknown command: ${cmd}. Run "relayweave --help" for usage.`);
}
