import { brotliCompress, brotliDecompressSync, constants } from 'zlib';
import { promisify } from 'util';
import { unstable_cache } from 'next/cache';

const brotliCompressAsync = promisify(brotliCompress);

// Next's data cache refuses entries over 2MB (silently, in production),
// so the two big downloads - Sleeper's 15MB players list and the 4MB
// historical values sheet - were never cached: every cold server instance
// fetched both again before rendering. Callers trim what they keep, and
// the text is Brotli-compressed before it goes into the cache.
const MAX_CACHED_CHARS = 1.9 * 1024 * 1024;

// Maximum compression (the 4MB sheet goes to ~1.1MB; lower qualities
// leave ~1.75MB, too close to the limit). It takes ~8s, so it runs on
// libuv's thread pool instead of blocking the server while a cache entry
// refreshes. Decompressing takes ~20ms.
async function compress(text: string): Promise<string> {
  const compressed = await brotliCompressAsync(Buffer.from(text), {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_LGWIN]: 24,
    },
  });
  return compressed.toString('base64');
}

function decompress(encoded: string): string {
  return brotliDecompressSync(Buffer.from(encoded, 'base64')).toString();
}

// Load text through Next's data cache, compressed. Returns the loader's
// text either way; if even the compressed text is too big to cache, it's
// returned uncached (with a warning) instead of failing.
export function cachedText(
  key: string,
  revalidateSeconds: number,
  load: () => Promise<string>
): () => Promise<string> {
  let oversized: string | null = null;

  const fill = async (): Promise<string | null> => {
    const text = await load();
    const encoded = await compress(text);
    if (encoded.length > MAX_CACHED_CHARS) {
      console.warn(`${key}: ${encoded.length} compressed chars is over the data cache limit; not cached`);
      oversized = text;
      return null;
    }
    return encoded;
  };

  // unstable_cache keys entries on the callback's source text as well as
  // keyParts, and each route's bundle minifies this module differently, so
  // every page filled its own copy. A bound function's source is always
  // "function () { [native code] }", leaving `key` to identify the entry.
  const cached = unstable_cache(fill.bind(null), [key], { revalidate: revalidateSeconds });

  return async () => {
    let encoded: string | null;
    try {
      encoded = await cached();
    } catch (error) {
      // Outside a Next server (scripts, tests) there's no data cache
      if (error instanceof Error && error.message.includes('incrementalCache missing')) {
        return load();
      }
      throw error;
    }
    if (encoded !== null) return decompress(encoded);
    if (oversized !== null) {
      const text = oversized;
      oversized = null;
      return text;
    }
    return load();
  };
}
