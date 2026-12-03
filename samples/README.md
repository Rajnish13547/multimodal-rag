# Sample data

Files for trying the app. Uploaded files are deleted after 7 days, so re-upload these whenever the library is empty.

## Library files (17)

| Type | Files |
|---|---|
| Text | `cats.txt`, `coffee_brewing_guide.txt`, `sleep_tips.txt`, `moon_facts.txt` |
| PDF | `plants.pdf` (1 page), `renewable_energy_basics.pdf` (3 pages, splits into 2 chunks) |
| Image | `cat_photo.jpg`, `cat_bw.png`, `coffee.jpg`, `rocket.jpg`, `astronaut.png`, `photographer.jpg`, `old_coins.png`, `moon_surface.jpg`, `galaxies_deep_field.webp` |
| Audio | `cat_talk.mp3`, `coffee_tips.mp3` (spoken, made with macOS `say`) |
| Video | `cat_video.mp4` (6 s), `space_galaxies.mp4` (8 s) |

The images are sample photos bundled with [scikit-image](https://scikit-image.org/docs/stable/api/skimage.data.html), which come from public-domain or freely licensed sources. The videos are slow pans over two of those images. The text and PDFs were written for this project.

## Questions to try

| Question | Expected results |
|---|---|
| Show me cats | cats.txt, cat photos, cat video, cat audio |
| How should I brew coffee? | Answer from the coffee guide, plus the coffee audio |
| A cup of coffee | Coffee guide, coffee photo, coffee audio |
| Show me the moon | moon_facts.txt, moon surface photo |
| How do wind turbines work? | Answer from the renewable energy PDF, with page numbers |
| Galaxies in deep space | Galaxy image, space video |
| What is the capital of France? | Nothing (unrelated) |

To search by file, attach `cat_photo.jpg` or `coffee.jpg` in the chat.

## Over-limit files (should be rejected)

| File | Why |
|---|---|
| `over-limit/audio_70s_too_long.mp3` | Audio limit is 60 s |
| `over-limit/video_35s_too_long.mp4` | Video limit is 30 s |

For a text file over the 1 MB limit, generate one: `head -c 1100000 /dev/zero | tr '\0' a > big.txt`

## Upload everything at once

From the repo root, replacing the URL with your backend:

```bash
API=https://multimodal-rag-9wnc.onrender.com
for f in samples/*.*; do [ "$f" = samples/README.md ] && continue; curl -s -F "files=@$f" "$API/api/upload" > /dev/null && echo "uploaded $f"; done
```

Or drag the files onto **Upload files** in the app.
