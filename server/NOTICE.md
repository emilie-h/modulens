# Licences of the PDF recognition service

This service runs software under different licences. This is a working note, not legal advice.

| Part | Licence | What it means here |
| --- | --- | --- |
| [homr](https://github.com/liebharc/homr) 0.7.1 (music recognition) | **AGPL-3.0** | Network copyleft, see below |
| rapidocr 3.10 (text recognition) | Apache-2.0 | Keep the notices |
| pypdfium2 5.15 (PDF rendering) | BSD-3-Clause / Apache-2.0 | Keep the notices |
| onnxruntime, numpy, Pillow, OpenCV | MIT / BSD / HPND / Apache-2.0 | Keep the notices |
| FastAPI, uvicorn | MIT / BSD-3-Clause | Keep the notices |

## homr is AGPL-3.0

Section 13 of the AGPL asks that people who use a modified version of the program over a
network can get its source. Modulens does more than run homr: `app/homr_batch.py` imports it
and wraps two of its functions to read where each symbol sits, which makes the service a
combined work. To stay on the safe side:

- The source of this service is public: <https://github.com/emilie-h/modulens>, and
  `GET /source` on the running service points there. Keep that link correct.
- Deploy only what is in that repository, so the source offered matches what runs.
- Give the Modulens code in `server/` a licence that is compatible with the AGPL, and add a
  `LICENSE` file to the repository. At the moment there is none.
- If this is ever offered commercially, or the source is meant to stay private, get legal
  advice or replace homr with a recogniser under a different licence first.

The static website (`web/`) does not use homr and does not call it directly: it only exchanges
files with the service over HTTP.
