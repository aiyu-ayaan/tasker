export type Channel = 'alpha' | 'beta' | 'stable';
export type Release = { tag_name: string; html_url?: string; body?: string | null; assets?: { name: string; browser_download_url: string }[] };
export type Offer = { version: string; url: string; notes: string };
export const REPO: string;
export const RELEASES: string;
export const DOWNLOADS: string;
export const CHANNELS: Channel[];
export function channelOf(version: string): Channel;
export function pick(releases: Release[], installed: string, channel: Channel, suffix: string | null): Offer | null;
