/**
 * Every IPC handler the main process registers, keyed by channel, so remote
 * transports can dispatch to the same functions Electron's IPC does.
 */
export type ChannelFn = (event: never, ...args: unknown[]) => unknown;

export const channelRegistry = {
  handlers: new Map<string, ChannelFn>(),
  listeners: new Map<string, ChannelFn>(),
};
