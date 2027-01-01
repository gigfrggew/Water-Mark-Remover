# Smarter repair guide: how the real picture comes back

A see-through watermark doesn't destroy the picture under it. So instead of painting something new, the app works out how the watermark was mixed in and takes it off again. It works on pictures, not on videos yet.

## The idea

Every pixel under a see-through watermark follows one rule:

```
seen = picture x keep + add
```

- **keep** is how much of the picture shines through. 0.6 means 60%.
- **add** is the colour the watermark puts on top.

Turned around, it gives the picture back: `picture = (seen - add) / keep`.

**Example:** a white mark with keep 0.6 and add 102. You see 162, so the picture was (162 - 102) / 0.6 = **100**.

## Words to know

| Word | Meaning |
|---|---|
| **Ink** | The rule of one watermark: its `keep` and `add` |
| **Edge pair** | Two spots on both sides of a letter's edge. The picture is nearly the same there, so the difference shows the rule |
| **Belief propagation** | Neighbouring pixels pass on what they "think" (watermark or not) until they agree |
| **Rim** | The thin edge of a letter, a mix of both sides. It is always painted new |
| **Solid mark** | Nothing shines through, so there is nothing to bring back |

## The steps

```mermaid
flowchart TD
  A[Your mark] --> B[Learn the rule from edges]
  B -->|sure| D[Find the letters and take them off]
  B -->|not sure| C[Try white and black at every strength]
  C -->|sure| D
  C -->|not sure| F[Paint the whole mark new]
  D --> E[Look for weaker and fainter pieces]
  E --> G[AI or Fast paints only the rims and lost spots]
```

All of this is in `src/engine/see-through.ts`, starting at `takeOff()`. `bringBack()` in `src/image/remove.ts` calls it before AI or Fast starts.

| Step | Function | Why it is needed |
|---|---|---|
| Learn the rule | `findLayer` | Each watermark has its own colour and strength |
| Busy pictures | `findPlain` | Leaves and bricks have more edges than the watermark, so the rule can't be learned there |
| Find the letters | `findStrokes` | Decides for each pixel whether it is under the watermark |
| Weaker pieces | `findPieces` | A logo is often weaker than its letters |
| Faint pieces | `findFaint` | White hardly shows on a bright sky |
| Be sure | `trusted` | A wrong rule would damage the picture |
| Match colours | `matchColours`, `evenOut` | Removes the last faint ghost |

## Box or brush?

| Watermark | Use |
|---|---|
| Small, in a corner | Box |
| White, on a fairly calm picture | Box |
| Large, tiled or coloured, on a busy picture | **Brush over just the letters** |
| A letter stayed behind | Brush over it and remove again |

If the app can't recognise the watermark, it repaints everything you marked. With a large box that means losing a lot of picture, and with the brush only what is under the letters.

## How well it works

Measured with 20 different watermarks, added to free photos so the clean original was known. Each was marked with one box and repaired with AI:

| Result | Count |
|---|---|
| Clean | 6 |
| Faint traces left | 2 |
| Picture kept, but some letters left | 5 |
| Box area smeared | 7 |

Those 7 came out far better with only the letters marked. Those marks were made by computer, so brushing by hand will be a little less exact.

## Good to know

- Small details under solid marks can't come back. They are painted as well as possible.
- Watermarks with several colours are often not recognised.
- Large marks take some seconds longer.
- Only edit pictures that you own or may edit.

## How it is tested

`tests/unit/see-through.test.ts` puts watermarks on made-up pictures and compares the result with the original. It also checks that pictures without a watermark are left alone. A test in `tests/e2e/image.spec.ts` does the same in a real browser.
