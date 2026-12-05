/**
 * What one file can add to a tarball beyond its content: its 512-byte header,
 * a PAX header of two blocks for a path the header cannot hold, and up to 511
 * bytes of padding to a whole block. The same again, less the padding, for
 * the entry of the directory it sits in, which some publishers write for each.
 */
const PER_FILE = 2 * (512 + 1024) + 511;

/** The two zero blocks that end a tar archive, padded to a 10,240-byte record. */
const END_OF_ARCHIVE = 10_240;

/**
 * gzip's header and trailer, with room for the optional fields a compressor
 * may write.
 */
const GZIP_FRAME = 1024;

/**
 * The most bytes a gzipped tarball of `fileCount` files, `unpackedSize` bytes
 * in all, can be. A packument gives these two numbers for a version and not
 * the tarball's own size.
 *
 * Input that does not compress comes out larger than it went in. Deflate's
 * fixed Huffman codes take at most nine bits a byte, and each block they code
 * adds ten bits more, so blocks as short as a small buffer makes them add up.
 * zlib, which npm, pnpm and yarn pack with, codes a block with those codes or
 * cheaper ones, and bounds its fixed-code output by one byte in 8, 256 and
 * 512 more, plus 4; that is the bound here. In practice it comes to about one
 * byte in 3,300 more at its defaults, and one in 25 at its smallest buffer.
 */
export const tarballSizeBound = (unpackedSize: number, fileCount: number): number => {
	const tar = unpackedSize + fileCount * PER_FILE + END_OF_ARCHIVE;
	return tar + Math.ceil(tar / 8) + Math.ceil(tar / 256) + Math.ceil(tar / 512) + 4 + GZIP_FRAME;
};
