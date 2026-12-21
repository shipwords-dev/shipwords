import { type PromptContext, type SlotKind, serverModels } from '@shipwords/jobs/models';
import catalog from '../site.models';

// Server only: never import this file from pages or components. site.models.ts holds only what the browser may see (id, name, price, slots) and is bundled into the client.

// One effect: 1.375–19.063 s of the viral TikTok Tiny Desk clip (skips the opening side view of the singer; 17.688 s, 4 shots). Same price for 1–5 people.
// Since 2026-10-28 the whole clip renders in one run: Kling 4.0 edit mode (Edit @video_1) replaces every person who has a photo entirely (face, hair and clothes from the photo);
// empty seats keep the original coaches. Tested: all 5 swapped 5/5, scene and cuts match the original, $3.06 at 720p, about 6 minutes.
// An earlier per-shot Seedance 2.0 mini pipeline (outfit photo edits, eye and nose masks, 4 segments, a check per segment) was structurally fragile and was dropped.
// Assets live in R2 under assets/tinydesk/:
// full-17s.mp4 is that span of the viral clip as is (720×1280, 24 fps, with the song), used as the reference video, the original for the face check and the base clip.
//
// Since 2026-11-10: Kling subject reference (character sheets). Each photo is prepped into 4 views, sent as one subject's 4 images and named like @Lead in the prompt.
// Based on the manual redo of two customer complaints on 11-09: same photos, subject reference swapped all 5 in one run, jersey numbers and logos right, no face mix-ups.
//
// Since 2026-11-15: no more subject reference, one image per person. Each photo is prepped into one two-panel reference image (face on the left, outfit
// from the neck down on the right), sent whole as that person's only reference, and the prompt says which shot, time span and spot each person is in.
// After 11-13 subject reference kept putting the lead at the front keyboard (five live jobs) and the checks didn't catch it; the same photos on the same
// Kling 4.0 route with one image per person and a time-span prompt got every seat right and a closer lead likeness (0.53 vs 0.49).

/** Who sits in each seat of the original, by position and outfit, so the model knows whom to replace. */
const WHO = {
  lead: 'the lead singer in the red cap and black hoodie',
  sax: 'the saxophone player in the navy hoodie',
  keys: 'the keyboard player in the white cap and black pullover',
  backLeft: 'the backing singer standing at the back left in the white pullover',
  backRight: 'the backing singer standing at the back right in the red jacket',
} as const;
type Seat = keyof typeof WHO;
const SEATS = Object.keys(WHO) as Seat[];

const list = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** Which shot and spot each seat is in (cuts at 5.333, 11.625 and 15.000 s), told to Kling by time span so it doesn't put the lead at the keyboard in the wide shots. */
const WHERE: Record<Seat, string> = {
  lead: 'They appear only in the solo close-up from 5.333 to 11.625 seconds, singing with the original mouth movements and gestures. They are alone in that close-up, with no second face, head or shoulder anywhere in the frame, including its edges, and with empty hands: no saxophone, mouthpiece or other instrument. They never appear in the wide shots or in the saxophone close-up.',
  sax: "They appear only in the saxophone close-up from 11.625 to 15.000 seconds, playing the original saxophone with the original playing action and camera angle; the original saxophone player's face, head and clothes are replaced completely.",
  keys: 'They sit at the keyboard in front, in the centre of both wide shots (0 to 5.333 seconds and 15.000 seconds to the end), and they are also the person partly visible in the lower right corner of the saxophone close-up.',
  backLeft:
    "They stand at the back on the viewer's left in both wide shots (0 to 5.333 seconds and 15.000 seconds to the end).",
  backRight:
    "They stand at the back on the viewer's right in both wide shots (0 to 5.333 seconds and 15.000 seconds to the end).",
};
/** How the prompt calls each seat; the contract test reads it from here instead of keeping its own copy. */
export const ROLE: Record<Seat, string> = {
  lead: 'The lead singer',
  sax: 'The saxophone player',
  keys: 'The keyboard player',
  backLeft: 'The backing singer at the back left',
  backRight: 'The backing singer at the back right',
};

/**
 * The one-image-per-person prompt, from the tested run: start with Edit @video_1 (written as Reference it becomes reference-to-video), say that each
 * reference image is one person with the face on the left and the outfit on the right, then give each seat who, which time span and which spot; empty
 * seats stay as in the original. The segment's imageName gives the images the @image_1… names Kling 4.0 expects.
 * Each name is followed by an appearance description (a vision model describes the prepped image; left out if that fails) to tell look-alikes apart.
 * The lead is alone in the close-up and holds no instrument (customers care most about those 6 seconds; one lineup was reordered 3 times over a second
 * face there), and no one takes an original performer's face (a customer in a white cap got the original keyboard coach's face). The animal sentence
 * only covers seats marked as pets; people always get human hands (an all-people job grew furry hands). Clothes keep their colors, logos, letters
 * and numbers: customers want their own team's jersey.
 */
function editPrompt(images: Readonly<Record<string, string>>, { kinds, describe }: PromptContext) {
  const filled = SEATS.filter((seat) => images[seat]);
  const empty = SEATS.filter((seat) => !images[seat]);
  const name = (seat: Seat) => images[seat]!;
  const pets = filled.filter((seat) => kinds[seat] === 'pet');
  const people = filled.filter((seat) => kinds[seat] !== 'pet');
  return [
    'Edit @video_1. Keep its four shots, exact camera cuts, camera movement, framing, background, instruments, microphones, headsets, lighting, timing and video duration.',
    'The wide shots show only the keyboard player and the two backing singers: do not add the lead singer or any other new person to them.',
    'Each reference image shows one performer. When it has two panels, the left panel is their face and the right panel is their outfit seen from the neck down (for an animal, its body); use both for that performer only and never show the panels themselves.',
    ...filled.map((seat) => `${ROLE[seat]} is ${name(seat)}${describe(seat)}. ${WHERE[seat]}`),
    ...(empty.length
      ? [
          `${list(empty.map((seat) => WHO[seat])).replace(/^t/, 'T')} ${empty.length > 1 ? 'stay' : 'stays'} exactly as in @video_1.`,
        ]
      : []),
    ...(pets.length
      ? [
          `${list(pets.map(name))} ${pets.length > 1 ? 'are animals: each becomes' : 'is an animal and becomes'} that animal completely, with its fur, face and paws; every visible hand of that performer, including raised hands, clapping hands, hands on the keyboard and hands partly outside the frame edges, becomes the animal's furry paws with no human fingers or skin.`,
        ]
      : []),
    ...(people.length
      ? [
          `${list(people.map(name))} ${people.length > 1 ? 'are people' : 'is a person'} with normal human hands and bare skin, never fur or paws.`,
        ]
      : []),
    ...(filled.length > 1
      ? [
          "Each replaced performer is a different individual and never takes another performer's place, face, clothes or instrument.",
        ]
      : []),
    'No replaced performer has the face of a performer from @video_1, even when they wear a similar cap, glasses or clothes.',
    "Each replaced performer keeps the face, hair and outfit from their own reference image in every shot, with the same colors, logos, letters and numbers, and keeps the original person's pose, head direction, gestures, facial expressions and mouth movements frame by frame. Do not add logos, letters or numbers that are not in the reference images.",
    'Natural skin texture, sharp detail and stable faces with no flicker.',
    'Keep the audio exactly identical to the original video. Do not add any new sounds.',
  ].join(' ');
}

/** Shot index (cuts at 5.333, 11.625 and 15.000 s): 0 wide, 1 lead close-up, 2 sax close-up, 3 wide. */
const SAX_SHOT = 2;

/**
 * How each seat is named in the repair (Pruna p-video-replace) prompt: by position only. By repair time the frame already holds the person Kling swapped in,
 * wearing the customer's clothes, so the original's clothes can't name them. Keys shows only half a face in the sax close-up's lower right, so that pass names the corner.
 */
function spot(seat: Seat, shots: readonly number[]) {
  if (seat === 'keys' && shots.includes(SAX_SHOT))
    return 'the person partly visible in the lower right corner';
  return {
    lead: 'the lead singer',
    sax: 'the saxophone player',
    keys: 'the keyboard player sitting at the front center',
    backLeft: 'the backing singer standing at the back left',
    backRight: 'the backing singer standing at the back right',
  }[seat];
}

/**
 * Pruna's official wording: one sentence naming who to replace by position, one keeping lip sync, motion, audio and camera.
 * The engine replaces one person per pass; replacing three in one pass with a prompt listing everything to keep changed mouths and gestures (a customer complaint on 11-18).
 */
function repairPrompt(
  slots: readonly string[],
  kinds: Readonly<Record<string, SlotKind>>,
  shots: readonly number[] = [],
) {
  const who = (slot: string) => (kinds[slot] === 'pet' ? 'animal' : 'person');
  const swaps = slots
    .map((slot, i) => `${spot(slot as Seat, shots)} with the ${who(slot)} from reference image ${i + 1}`)
    .join(', and ');
  return `Replace ${swaps}. Keep lip sync, motion, audio, and camera from the source video. Do not change anyone else or the background.`;
}

const CLIP = 'assets/tinydesk/full-17s.mp4';

/**
 * Each photo becomes two prep images (one prep each). The first is a two-panel reference image, sent whole to Kling: a front head-and-shoulders close-up on the left (a large, sharp face) and the front of the outfit
 * from the neck to the waist on the right (jersey number in frame, no second face). A refused or failed prep falls back to the original photo. Outfits
 * stay as is (logos, numbers, wigs, hats): "plain clothes, no logos" erased customers' jerseys (two complaints on 11-09). The base wording was tested on
 * those 10 photos (close-up vs original 0.75–0.88); the two-panel version on three photos: one face each, 0.85–0.95 vs the originals, but drawn down
 * to the hips it invented trousers the photo didn't show, so it stops at the waist.
 */
const PREP_BASE =
  'Make a realistic reference photo of the main person or animal in this image, for a character reference sheet. Keep exactly the same individual: the same face and features, skin tone or fur, age, hairstyle, glasses and facial hair, with natural skin or fur texture. Only this one subject: remove any other people or animals and their arms or hands, phone status bars, app interface, captions, stickers and watermarks. Keep their own outfit exactly as in the photo, including any wig, hat, glasses and accessories, and keep every logo, letter, number and team mark on the clothes exactly as it is. Plain light wall background, soft even daylight, sharp focus, no added text, labels or borders.';
/**
 * The second: a front chest-up portrait, used only as the identity photo for repair (Pruna) and the likeness check (repair.photoView), never sent to Kling; the replace model would take the two-panel image's headless torso for a second person.
 * Pruna recommends a front chest-up identity photo: it replaces the whole person, not just the face.
 */
const PREP_FACE = `${PREP_BASE} Output one front-facing chest-up portrait of this individual, from the top of the head down to the chest with the top of their outfit visible, centered, relaxed natural smile, face large and sharp, nobody else in the image.`;
const PREP_PAIR = `${PREP_BASE} Output exactly one borderless 1 by 2 character reference sheet: two equal portrait panels side by side covering the entire canvas, divided exactly at 50% width, with no gap or line between them. Each panel shows the same individual independently, wholly inside its own panel. Left panel: front-facing head-and-shoulders close-up, relaxed natural smile, face large and sharp. Right panel: the same individual front-facing, framed from the neck down to the waist so the face is not shown again; for a person, the whole front of their top with its logo, letters or number and any badge or accessory clearly visible; for an animal, its body and coat. Show only what the photo shows: do not add trousers, shoes or other clothing that is not visible in it. Keep identical skin tone or fur, outfit, colors, letters, numbers and team marks in both panels. Do not mirror or invent visible clothing details. Same pale background and lighting in both panels. No labels, captions or borders.`;

export default serverModels(catalog, {
  'tiny-desk': {
    upstream: 'yir',
    upstreamModel: 'klingai/kling-4.0',
    // Kling is quoted at $3.06 (billed as 18 s), capped at 3.40. A missed swap does not rerun Kling: Pruna repairs it one person per pass,
    // up to 5 passes at 0.40 each (an 8 s wide shot costs about $0.24).
    // Once Kling has charged, credits are not refunded: if someone is still missed after the repairs, the version with the fewest misses is delivered and REVIEW_EMAIL gets a review alert.
    // Prep: two images per person (two-panel and face), five people cost $0.085, capped at $0.15; a slow one gets no hedge copy (prep.hedge: false),
    // since two copies could look different. Describing each person through the Vercel AI Gateway with GPT 6.2 Sol costs about $0.006 per person.
    // Caps add up to Kling 3.40 + repair 5×0.40 + prep 0.15 = 5.55.
    // The job cap of 5.60 stays below the net per video of the cheapest pack (10 for $59.99, about 5.80 after fees), so even a fully repaired job breaks even.
    maxCost: '5.60',
    // Usually about 8 minutes (6 to generate, 2 for the face check and compose); each repair round adds a few minutes, plus room for upstream queues.
    timeoutMinutes: 45,
    // Order materials are kept: when a job starts, the engine copies the customer's photos to jobs/<id>/kept/uploads/ in storage (/files never serves it).
    // uploads/ is still deleted after 2 days, so public links expire; the privacy policy says a private copy stays with the order until the customer asks to delete it.
    keepUploads: true,
    effect: {
      slots: catalog
        .find((model) => model.id === 'tiny-desk')!
        .effect!.slots.map((slot) => ({ ...slot, prep: [PREP_PAIR, PREP_FACE] })),
      prep: {
        upstreamModel: 'openai/gpt-image-2.5-sunburst',
        // Two 3:4 portrait panels side by side make 3:2 (1536×1024); the ratio applies to every prep, so the face is 3:2 too, centered.
        parameters: { resolution: '1K', aspect_ratio: '3:2' },
        maxCost: '0.015',
        hedge: false,
      },
      // Describe the two-panel image (view 0): it shows both face and clothes. Uses GPT 6.2 Sol through the Vercel AI Gateway (compared on 2026-11-20):
      // the old instruction asked for a team name, and Llama 4 Scout and Haiku made up school and team names from logos; this constrained instruction
      // asks only for what is in the image, and Sol reads it accurately. About 4 s and $0.006 per image.
      // Without AI_GATEWAY_API_KEY it falls back to Workers AI; on failure or an empty answer there is no description and the job runs on.
      describe: {
        model: 'openai/gpt-6.2-sol',
        instruction: [
          'Write one short phrase, at most 20 words, that tells this person or animal apart from other people in a band. It is pasted into a video prompt, so every word must be true of the image.',
          'If the image has two panels, both show the same single individual (a face close-up and the outfit from the neck down): describe that one individual. Never mention panels, the background, the pose or a missing head.',
          'For a person, in this order: gender; age as a decade such as "in his 30s" or "in her 30s"; hair colour, length and style (or bald); facial hair; glasses; then the main garments with their colours.',
          'End with the one most distinctive detail, if any: a number or words printed on the clothing, a logo described by its shape and colour, or a standout accessory.',
          'Copy printed numbers and words exactly, and only when they are clearly readable. Never add a team, school, brand or place name that is not printed in the image: do not infer one from a logo, symbol or colours.',
          'Leave out anything you are not sure of; leaving a detail out is better than guessing it.',
          'For an animal: species, breed only if obvious, and colours.',
          'No names and no guesses about who it is. Output only the phrase, with no full stop.',
        ].join(' '),
        view: 0,
      },
      segments: [
        {
          id: 'full',
          referenceVideo: CLIP,
          slots: ['lead', 'sax', 'keys', 'backLeft', 'backRight'],
          prompt: editPrompt,
          // Kling 4.0 (through Yir) names images @image_1, not the engine's default @image1.
          imageName: (n) => `@image_${n}`,
          // duration must be a whole number: the 17.688 s reference asks for 18 s, which comes back as 18.04 s with each cut 1–6 frames late; compose re-aligns shot by shot.
          // generate_audio can only be on with Yir; compose swaps the original song back in.
          parameters: { duration: 18, resolution: '720p', aspect_ratio: 'auto' },
          maxCost: '3.40',
          target: 17.688,
          cuts: [5.333, 11.625, 15.0],
          base: CLIP,
          // Original face centers, from the start of each one's shot (band 0 s, lead 5.4 s, sax 11.67 s); keys also has the half face in the sax close-up's lower right (12.5 s).
          // Threshold 0.45: swapped faces score at most 0.28; the original person present scores 0.78–0.94, and a 2-second leftover side view of the original lead (a live job) 0.52;
          // a lead profile whose nose resembles the original can reach 0.58, but when it also looks like the user's photo the engine treats it as a false positive (likeness passes).
          check: {
            original: CLIP,
            faces: {
              keys: [
                [0.395, 0.496, 0],
                [0.87, 0.824, 12.5],
              ],
              backLeft: [0.073, 0.204, 0],
              backRight: [0.859, 0.224, 0],
              lead: [0.793, 0.323, 5.4],
              sax: [0.186, 0.287, 11.67],
            },
            maxSimilarity: 0.45,
          },
          // Which shots each person appears in is fixed: the wide shots (shots 1 and 4) share one camera and are one group, joined into one clip and repaired together
          // so a person's face and accessories match in both; the sax close-up is another group (sax and keys in the lower right).
          // One person per pass with only their photo; the cut clip carries the same span of the song (Pruna lip-syncs to it), and the output replaces the whole frame:
          // no crops and no background-aligned paste-back. On 11-18 a customer complaint showed three swaps in one pass changing mouths and gestures, and aligned
          // paste-back leaving double faces at the edges; pasting back only the face looked obviously spliced.
          repair: {
            upstreamModel: 'pruna/p-video-replace',
            prompt: repairPrompt,
            parameters: { resolution: '720p' },
            maxCost: '0.40',
            rounds: 5,
            onMiss: 'deliver',
            isolateFailures: true,
            shots: [
              ['keys', 'backLeft', 'backRight'],
              ['lead'],
              ['sax', 'keys'],
              ['keys', 'backLeft', 'backRight'],
            ],
            // Also repair a face unlike the photo, or clearly more like another customer in that seat (the engine takes the face by position; another
            // photo must score swapMargin higher). Thresholds come from replaying 24 stored Kling outputs on 11-18: the right lead scores 0.44–0.74, a wrong
            // person ≤0.21, and the old 0.5 would have repaired about a third needlessly. Keys in the wide shots: the right person 0.61–0.78, a wrong
            // or unrecognizable one ≤0.29, 0.37 after a Pruna repair; only the two wide shots count, not the half face in the sax close-up's corner.
            // No threshold for back left (the same person scores 0.15–0.53 across jobs), the sax profile (0.11–0.55, overlapping wrong people) or that corner.
            // Back right (added 12-07 after a complaint: a stranger at back right, another customer's face at the keyboard): across 19
            // one-image-per-person jobs the right person scores 0.37–0.72, wrong ones 0.18 and 0.21, so 0.30. The sax is still unchecked: a
            // right person under a hat brim scored 0.135, a stranger 0.178.
            likeness: { lead: 0.4, keys: { min: 0.35, shots: [0, 3] }, backRight: 0.3 },
            // A swap: another customer's photo beats the seat's own by more than this. Right people in the checked seats beat it by at most
            // +0.007; the swapped keyboard seat of that complaint by +0.133. Down from the default 0.2.
            swapMargin: 0.1,
            // Repair and the likeness check use the second prep image (front chest-up), not the two-panel image sent to Kling.
            photoView: 1,
          },
        },
      ],
      // Output: the original song from 1.375–19.063 s of the viral clip, 720×1280, 24 fps.
      compose: {
        stableLinks: true,
        audio: 'assets/tinydesk/song.m4a',
        audioStart: 1.375,
        audioDuration: 17.688,
        width: 720,
        height: 1280,
        fps: 24,
      },
    },
  },
});
