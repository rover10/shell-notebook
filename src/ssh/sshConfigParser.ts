import * as fs from 'fs';
import { SSHHostEntry } from './types';

export function parseSSHConfig(configPath: string): SSHHostEntry[] {
  let content: string;
  try {
    content = fs.readFileSync(configPath, 'utf-8');
  } catch {
    return [];
  }

  const entries: SSHHostEntry[] = [];
  let current: Partial<SSHHostEntry> | null = null;

  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const match = line.match(/^(\S+)\s+(.+)$/);
    if (!match) {
      continue;
    }

    const [, key, value] = match;

    switch (key.toLowerCase()) {
      case 'host':
        // Push previous entry if valid
        if (current?.host && current?.hostname) {
          entries.push(current as SSHHostEntry);
        }
        // Skip wildcard entries
        if (value.includes('*')) {
          current = null;
        } else {
          current = { host: value };
        }
        break;
      case 'hostname':
        if (current) {
          current.hostname = value;
        }
        break;
      case 'port':
        if (current) {
          current.port = parseInt(value, 10);
        }
        break;
      case 'user':
        if (current) {
          current.user = value;
        }
        break;
      case 'identityfile':
        if (current) {
          current.identityFile = value;
        }
        break;
    }
  }

  // Push last entry
  if (current?.host && current?.hostname) {
    entries.push(current as SSHHostEntry);
  }

  return entries;
}
