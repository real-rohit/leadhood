import { hasMcpScope, isMcpClientId, MCP_CLIENTS, inferMcpClientTypeFromOAuth } from './mcp.constants';
import { decryptSecret, encryptSecret } from './mcp-crypto.util';

describe('hasMcpScope', () => {
  it('allows everything with *', () => {
    expect(hasMcpScope(['*'], 'leads.delete')).toBe(true);
  });

  it('allows exact scope', () => {
    expect(hasMcpScope(['inbox.write'], 'inbox.write')).toBe(true);
  });

  it('lets write imply read', () => {
    expect(hasMcpScope(['leads.write'], 'leads.read')).toBe(true);
  });

  it('lets delete imply write and read', () => {
    expect(hasMcpScope(['inbox.delete'], 'inbox.write')).toBe(true);
    expect(hasMcpScope(['inbox.delete'], 'inbox.read')).toBe(true);
  });

  it('denies unrelated modules', () => {
    expect(hasMcpScope(['leads.read'], 'inbox.write')).toBe(false);
  });
});

describe('MCP_CLIENTS', () => {
  it('lets Claude and ChatGPT stay connected together', () => {
    const claude = MCP_CLIENTS.find((c) => c.id === 'claude');
    const chatgpt = MCP_CLIENTS.find((c) => c.id === 'chatgpt');
    expect(claude?.simultaneous).toBe(true);
    expect(chatgpt?.simultaneous).toBe(true);
    expect(isMcpClientId('claude')).toBe(true);
    expect(isMcpClientId('chatgpt')).toBe(true);
    expect(isMcpClientId('perplexity')).toBe(true);
    expect(isMcpClientId('gemini')).toBe(true);
    expect(isMcpClientId('cursor')).toBe(true);
  });

  it('does not unique-lock a client type to one key', () => {
    expect(MCP_CLIENTS.every((c) => c.simultaneous)).toBe(true);
  });
});

describe('encryptSecret', () => {
  it('round-trips a token so it can be copied later', () => {
    const raw = 'viq_mcp_testtoken';
    expect(decryptSecret(encryptSecret(raw))).toBe(raw);
  });
});

describe('inferMcpClientTypeFromOAuth', () => {
  it('infers chatgpt from chatgpt.com redirect', () => {
    expect(inferMcpClientTypeFromOAuth({ redirectUri: 'https://chatgpt.com/auth/callback' })).toBe('chatgpt');
    expect(inferMcpClientTypeFromOAuth({ redirectUri: 'https://chat.openai.com/auth/callback' })).toBe('chatgpt');
  });

  it('infers claude from claude.ai redirect', () => {
    expect(inferMcpClientTypeFromOAuth({ redirectUri: 'https://claude.ai/callback' })).toBe('claude');
  });

  it('infers gemini from gemini.google.com redirect', () => {
    expect(inferMcpClientTypeFromOAuth({ redirectUri: 'https://gemini.google.com/auth' })).toBe('gemini');
  });

  it('recognizes the Gemini web OAuth relay even with a generic client name', () => {
    expect(inferMcpClientTypeFromOAuth({
      redirectUri: 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-123-api_ventaiq_in',
      clientName: 'Leadhood Live Connect',
      explicitType: 'claude',
    })).toBe('gemini');
  });

  it('infers from client name if redirect is generic', () => {
    expect(inferMcpClientTypeFromOAuth({ redirectUri: 'https://localhost', clientName: 'ChatGPT Plugin' })).toBe('chatgpt');
    expect(inferMcpClientTypeFromOAuth({ redirectUri: 'https://localhost', clientName: 'Anthropic Claude' })).toBe('claude');
  });

  it('falls back to custom if unknown', () => {
    expect(inferMcpClientTypeFromOAuth({ redirectUri: 'https://unknown.com', clientName: 'Unknown App' })).toBe('custom');
    expect(inferMcpClientTypeFromOAuth({})).toBe('custom');
  });

  it('uses explicitType if valid', () => {
    expect(inferMcpClientTypeFromOAuth({ explicitType: 'chatgpt' })).toBe('chatgpt');
    expect(inferMcpClientTypeFromOAuth({ explicitType: 'invalid' })).toBe('custom');
  });
});
