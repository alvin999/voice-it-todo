import { describe, expect, it } from 'vitest';
import { resolveSafeBaseUrl } from '../byokAi';
import {
  DEFAULT_PBKDF2_ITERATIONS,
  MIN_KEY_PASSWORD_LENGTH,
  sealApiKey,
  unsealApiKey,
} from '../keyCrypto';

describe('resolveSafeBaseUrl', () => {
  it('returns default preset URL when candidate is empty', () => {
    expect(resolveSafeBaseUrl('openai', '')).toEqual({
      url: 'https://api.openai.com/v1',
      valid: true,
    });
  });

  it('allows valid HTTPS URLs matching the provider origin', () => {
    expect(resolveSafeBaseUrl('openai', 'https://api.openai.com/v1/')).toEqual({
      url: 'https://api.openai.com/v1',
      valid: true,
    });
  });

  it('rejects non-HTTPS URLs for cloud providers', () => {
    const result = resolveSafeBaseUrl('openai', 'http://api.openai.com/v1');
    expect(result.valid).toBe(false);
    expect(result.url).toBe('https://api.openai.com/v1');
  });

  it('rejects mismatched origins to prevent API key exfiltration', () => {
    const result = resolveSafeBaseUrl('gemini', 'https://evil.example.com/v1beta');
    expect(result.valid).toBe(false);
    expect(result.url).toBe('https://generativelanguage.googleapis.com/v1beta');
  });

  it('rejects malformed URLs', () => {
    const result = resolveSafeBaseUrl('claude', 'not-a-valid-url');
    expect(result.valid).toBe(false);
    expect(result.url).toBe('https://api.anthropic.com/v1');
  });

  it('allows localhost/127.0.0.1 HTTP and HTTPS for ollama, but blocks remote HTTP', () => {
    expect(resolveSafeBaseUrl('ollama', 'http://localhost:11434/v1')).toEqual({
      url: 'http://localhost:11434/v1',
      valid: true,
    });
    expect(resolveSafeBaseUrl('ollama', 'http://127.0.0.1:11434/v1')).toEqual({
      url: 'http://127.0.0.1:11434/v1',
      valid: true,
    });
    expect(resolveSafeBaseUrl('ollama', 'https://ollama.example.com/v1')).toEqual({
      url: 'https://ollama.example.com/v1',
      valid: true,
    });
    expect(resolveSafeBaseUrl('ollama', 'http://remote.example.com:11434/v1').valid).toBe(
      false
    );
  });
});

describe('keyCrypto password sealing', () => {
  it('seals and unseals an API key using PBKDF2 + AES-GCM', async () => {
    const secret = 'sk-test-secret-123456';
    const password = 'strong-passphrase-99';

    const envelope = await sealApiKey(secret, 'password', password);
    expect(envelope.mode).toBe('password');
    expect(envelope.iterations).toBe(DEFAULT_PBKDF2_ITERATIONS);
    expect(envelope.ciphertext).toBeTruthy();
    expect(envelope.ciphertext).not.toContain(secret);

    const decrypted = await unsealApiKey(envelope, password);
    expect(decrypted).toBe(secret);
  });

  it('rejects passwords shorter than MIN_KEY_PASSWORD_LENGTH', async () => {
    await expect(
      sealApiKey('sk-test', 'password', '1'.repeat(MIN_KEY_PASSWORD_LENGTH - 1))
    ).rejects.toThrow();
  });

  it('throws LOCKED when unsealing password envelope without password', async () => {
    const envelope = await sealApiKey('sk-test', 'password', 'strong-passphrase-99');
    await expect(unsealApiKey(envelope)).rejects.toThrow('LOCKED');
  });

  it('fails decryption with an incorrect password', async () => {
    const envelope = await sealApiKey('sk-test', 'password', 'strong-passphrase-99');
    await expect(unsealApiKey(envelope, 'wrong-passphrase-00')).rejects.toThrow();
  });
});
