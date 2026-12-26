/**
 * The name of a CI image a product publishes (#5710): its repository, its
 * tag, its set's suffix, and the digest a release's build recorded for it.
 *
 * A release builds each image in two sets, on Debian and on Chainguard
 * bases. Both share a repository, and a Chainguard tag ends in
 * {@link CHAINGUARD_SUFFIX}, so a tag names its set.
 *
 * The images' contents are `@intentius/chant/ci-image`'s, and so is the one
 * table of recorded checksums, `CI_TOOL_SHA256` (`ciToolSha256`). This
 * module imports nothing.
 */

/** The registry the products publish to. */
export const PRODUCT_REGISTRY = "ghcr.io/intentius";

export type ImageSet = "debian" | "chainguard";
export const IMAGE_SETS: readonly ImageSet[] = ["debian", "chainguard"];

/** The end of a Chainguard image's tag and release name. */
export const CHAINGUARD_SUFFIX = "-chainguard";

/** `name` as `set` spells it: `x` on Debian, `x-chainguard` on Chainguard. */
export function inSet(name: string, set: ImageSet): string {
  return set === "chainguard" ? `${name}${CHAINGUARD_SUFFIX}` : name;
}

export interface ImageRef {
  repository: string;
  tag: string;
  /** The registry digest, `sha256:…`, known once the image is published. */
  digest?: string;
}

/** How a pipeline names the image: by digest when it is known, with the tag kept beside it. */
export function imageReference(ref: ImageRef): string {
  return `${ref.repository}:${ref.tag}${ref.digest ? `@${ref.digest}` : ""}`;
}

/** The end of an image name pinned by digest. */
export const IMAGE_DIGEST = /@sha256:[0-9a-f]{64}$/;

/** A tool in a tag: the word the tag spells it with, and its version. */
export type ImageTagTool = readonly [word: string, version: string];

/** An image's tag: the product's version, then each tool, then the set: `1.2.3-abc4.5.6-chainguard`. */
export function productImageTag(version: string, tools: readonly ImageTagTool[], set: ImageSet = "debian"): string {
  return inSet([version, ...tools.map(([word, v]) => `${word}${v}`)].join("-"), set);
}

/** The digests a release's build recorded, by `<repository>:<tag>`. */
export type ImageDigests = Readonly<Record<string, string>>;

/** The image `name` (`<product>-<image>`) at `tag`, with its digest when the build recorded one. */
export function productImage(name: string, tag: string, digests: ImageDigests, registry: string = PRODUCT_REGISTRY): ImageRef {
  const repository = `${registry}/${name}`;
  const digest = Object.hasOwn(digests, `${repository}:${tag}`) ? digests[`${repository}:${tag}`] : undefined;
  return { repository, tag, ...(digest ? { digest } : {}) };
}

/**
 * Whether this build can name an image of `set`. A build that recorded
 * digests and none of a Chainguard image belongs to a release that published
 * Debian images alone. A build with no digests, such as a checkout, names
 * images by tag in either set.
 */
export function carriesImageSet(set: ImageSet, digests: ImageDigests): boolean {
  const names = Object.keys(digests);
  return set === "debian" || names.length === 0 || names.some((n) => n.endsWith(CHAINGUARD_SUFFIX));
}
