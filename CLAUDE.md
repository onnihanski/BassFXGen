# B2 Four -sävygeneraattori

Selainsovellus, joka generoi patch-reseptejä Zoom B2 Four -bassoefektipedaalille.
Käyttäjä näppäilee reseptin pedaaliin käsin. Vaihe 1 ei kommunikoi pedaalin kanssa lainkaan.

## Työskentelytapa

- Käyttäjä opettelee Claude Codea tällä projektilla. Tee yksi pieni, toimiva askel kerrallaan
  ja kerro lyhyesti englanniksi, mitä muutit ja miksi.
- Claude Coden työskentelykieli (vastaukset, selitykset, commit-viestit) on englanti.
- Edistymistä seurataan GitHub-issueissa (milestonet "Phase 1" ja "Phase 2").
  Viittaa issueen commit-viestissä ("Closes #N"), ja tee uusi issue, jos työhön tulee uusi askel.
- Kysy ennen kuin lisäät riippuvuuksia (npm-paketteja) tai build-työkaluja.
- Käyttöliittymän tekstit (myös styles.json:n tyylinimet) ovat englanniksi (päätetty 2026-12-08).
  Efektien ja parametrien nimet pysyvät kuten Zoomin PDF:ssä. Koodi, muuttujat ja kommentit englanniksi.

## Tekniikka

- Pelkkä HTML + CSS + JavaScript (ES-moduulit), ei frameworkia eikä build-vaihetta.
- Paikallinen palvelin: `python -m http.server 8000` → http://localhost:8000
  (ES-moduulit eivät toimi file://-osoitteesta.)
- Kehitysselain: Firefox (Windows).
- Testit: Noden sisäänrakennettu testiajuri (`node --test`) generaattorin logiikalle.
  Aja testit komennolla `npm test` (= `node --test`). `node --test tests/` ei toimi Node 22:ssa,
  koska se lukee kansion tiedostona; yksittäinen tiedosto: `node --test tests/library.test.js`.

## Rakenne

```
index.html
css/style.css
js/main.js          käyttöliittymä
js/generator.js     generointilogiikka (puhdas, ei DOM:ia → testattava); generateNear = "More like this" (#121)
js/ratings.js       tykkäykset: efektipainot ja nuppien kallistus (knobLeanings, #120) (puhdas, testattava)
js/rules.js         ketjun järjestys- ja rajoitussäännöt (msplus-kit:stä, ks. alla)
js/pedals.js        pedaaliprofiilit: kirjaston faktat (rajat, järjestys, soitin, pedalEffects, borrowsFrom) + sovelluksen kentät (effectsPath, stylesPath, calibration, midiPath)
js/pedal-data.js    toiselta pedaalilta lainattu data (MS-60B+ käyttää B2:n tyylipohjia ja Sounds like -reseptejä ilman puuttuvia efektejä) (puhdas, testattava)
js/random.js        siemennettävä satunnaislukugeneraattori (mulberry32) (msplus-kit:stä)
js/zoom-sysex.js    Zoomin SysEx-viestit (puhdas, testattava), vaihe 2
js/zoom-patch.js    pedaalin patch-datan (PTCF) purku reseptiksi (puhdas, testattava), vaihe 2
js/midi.js          Web MIDI -yhteys pedaaliin, vaihe 2
js/pedal-ui.js      "Pedal (MIDI)" -osio sivulla, vaihe 2
js/live-sync.js     Live-tila: lähettää pedaaliin vain muuttuneet parametrit (puhdas, testattava)
js/param-grid.js    nuppien todelliset askeleet (step/steps/stepsByMode, #27) (msplus-kit:stä)
js/tone-profile.js  sävyprofiili (basso/keski/diskantti, drive, kompressio, modulaatio, delay, reverb, oktaavi) → resepti; yhteinen "Match from audio"- ja "Describe your tone" -toiminnoille (#61) (puhdas, testattava)
js/audio-analysis.js äänitiedoston mittaus → sävyprofiili, Web Audio vain sivulla (#61) (puhdas, testattava)
js/match-ui.js      "Match from audio" -osio (#61)
js/match-refine.js  "Refine match" (#135): sovitetun reseptin korjaussilmukka (etäisyys, korjattu pyyntö, paras kierros, reagoimattomat kentät jäädytetään) (puhdas, testattava)
js/match-render.js  "Refine match": resepti Listenin läpi offline-renderöintinä ja mittaus kuten klippi (vain sivulla)
js/share-link.js    jakolinkki: resepti sivun osoitteessa (#v2/..., v1 aukeaa yhä), muistiinpanot, nimimerkki, "based on", setlist-linkit (#set1/...); formaatti issuessa #73, pidä vakaana (galleria käyttää) (puhdas, testattava)
js/link-codec.js    jakolinkkien koodaus ja purku (v1, v2, set1) (msplus-kit:stä); share-link.js vie sen uudelleen
js/recipe.js        reseptin tekstirajat, siivous ja tarkistus (checkRecipe), yhteinen suosikeille ja jakolinkeille (msplus-kit:stä)
js/community.js     yhteisögalleria: issue-lomakkeen luku, lähetyksen tarkistus, galleriadata, suodatus (#70–#72) (puhdas, testattava)
js/community-page.js community.html-sivu (galleria, tykkäykset, giscus-kommentit)
js/daily.js         päivän patch: päivämäärästä siemen ja tyyli, sama kaikille (#76) (puhdas, testattava)
js/daily-ui.js      "Patch of the day" -osio (#76)
js/describe.js      Describe-tila: vapaa tekstikuvaus → resepti sanaston ja tyylipohjien avulla (puhdas, testattava)
js/ai-tone.js       "Use my AI" (#166): käyttäjän oma tekoäly (Claude, OpenAI, Ollama, muu OpenAI-yhteensopiva) lukee Describe-kuvauksen; pyyntö sisältää pedaalin efektit ja nuppialueet, vastaus korjataan säännöillä, askelilla ja gain-rajalla (puhdas, testattava, fetch annetaan)
js/ai-ui.js         "Use my AI" -kytkin ja AI settings Describe-osiossa; avaimet bassfxgen.aiKeys (ei koskaan varmuuskopioon), muut asetukset bassfxgen.ai
js/recipe-image.js  "Save as image": resepti PNG-kuvana (Glass-ilme, pedaalit, nupit, jakolinkki), asettelu ja piirto canvasille (puhdas, testattava) (#68)
js/image-export.js  kuvan teko ja tallennus tai jakaminen puhelimessa (#68)
js/sounds-like.js   "Sounds like": tunnettuja pedaaleja ja vahvistimia jäljittelevät valmisreseptit, tarkistus ja reseptiksi muunto (puhdas, testattava)
js/sounds-like-ui.js "Sounds like" -osio sivulla
js/song-tones.js    "Tone of a song" (#122): kappaleet ja bändit Describe-sanastoksi (withSongs), ehdotukset kirjoittaessa (puhdas, testattava)
js/preview-plan.js  "Listen" (#94): resepti → Web Audio -rakennuspalikoiden suunnitelma, kuuluu karkealta luonnokselta, ei Zoomin ääneltä; kaikki luvut arvauksia (puhdas, testattava)
js/preview-loops.js "Listen": selaimessa tehdyt basso- ja kitaraluupit (Karplus-Strong, ei lisenssiä), mihin tahansa tempoon (#105) (puhdas, testattava)
js/bass-samples.js  "Listen": oikeat äänitetyt bassonuotit (#172) sormi- ja plektraluupeille (Karoryfer Black And Blue Basses, CC0, DI); WAV-luku, lataus sivulla; slap ja kitara yhä Karplus-Strong (puhdas, testattava)
js/preview-audio.js "Listen": Web Audio -solmut suunnitelmasta, luuppi/oma tiedosto/live-sisääntulo
js/preview-dsp.js   "Listen": näytekohtaiset efektit (THE VIBE #184: Uni-Vibe neljällä lampun ohjaamalla all-pass-asteella, kondensaattorit ja nopeus 0–7,6 Hz DAFx 2019 -artikkelista, lampun ajat ARVAUS; oktaavijakaja #182: analoginen kääntää suodatetun sisääntulon napaisuuden kuten OC-2, MOD = chorus alaoktaavissa, ei seuraa alle 42 Hz (ARVAUS käyttäjäraportista); BASS OCTAVERin LO/HI hyllyinä, 5 = tasainen; SweepFilter #188: verhokäyrä- ja LFO-suotimet, pyyhkäisy oktaaveina, negatiivinen SENSE = alaspäin (ARVAUS), SEQUENCE FILTERin kuviot keksittyjä; HARMONY valitsee terssin tai sekstin soitetusta nuotista KEYn asteikossa; noise gate, slow attack, sävelkorkeutta seuraava syntikka, kompressori #174: ei look-aheadia eikä automaattista make-upia, tunnistintyyli alkuperäisen mukaan peak/opto/rms(dbx 160)/fet(1176), kaksi kaistaa) (puhdas, testattava); ilman workletia kompressori on selaimen oma
js/preview-worklet.js "Listen": ajaa preview-dsp.js:n AudioWorkletissa; ilman workletia nämä efektit kuuluvat kuivina
vendor/signalsmith-stretch/  Signalsmith Stretch 1.3.2 (npm, MIT, lisäys hyväksytty 2026-12-22, #186), muokkaamaton (tests/vendor.test.js): sointuja kestävä sävelkorkeuden siirto Listenissä (PITCHSHIFT, POLYPHONIC); ladataan vasta tarvittaessa, viive 240 ms, jonka js/preview-audio.js tasaa kuivaan ääneen ja rumpuihin. MONO- ja HARMONY-efektit ja live-sisääntulo käyttävät preview-dsp.js:n MonoShifteriä (jakso kerrallaan, vireessä matalilla nuoteilla)
js/preview-voicing.js "Listen": säröjen piirit alkuperäisistä pedaaleista (#170): Tube Screamer, RAT, Big Muff, Fuzz Face (ElectroSmash), B3K; leikkausasteet, kiinteät suotimet, puhdas termi; alkuperäisten faktat, Zoomin vastaavuus ARVAUS (puhdas, testattava)
js/preview-tonestack.js "Listen": putkivahvistimien passiivinen sävypiiri (Yeh & Smith) IIR-suotimena; mikä Zoomin vahvistin saa minkä piirin on arvaus nimestä (puhdas, testattava)
js/preview-amp-eq.js "Listen": vahvistimien ja 1073:n EQ alkuperäisten manuaaleista (#178): SVT, B-15 (FLIPTOP), DB 750, SWR, EBS HD360, Trace pre-shape, Markbass VLE/VPF, Neve 1073; taajuudet ja dB-alueet faktoja, Zoomin nupin vastaavuus ARVAUS (puhdas, testattava)
js/preview-cabinet.js "Listen": kaiutinkaapit laskettuina impulssivasteina (ei tallenteita eikä lisenssejä); käyrät ja vahvistin→kaappi arvauksia (puhdas, testattava)
js/drum-synth.js    "Listen": selaimessa tehdyt rummut (oskillaattorit + kohina, ei näytteitä), groovet askelruudukkoina, pedaalin rytmikuvio → groove, count-in (#109) (puhdas, testattava)
js/ab-compare.js    "Listen": A/B-vertailu, äänenvoimakkuuden tasaus (offline-renderöinti), sokkotila (#113) (puhdas, testattava)
js/take-recorder.js "Listen": otot (Listenin ääni tai oma sisääntulo + rummut), WAV-koodaus sivulla, tiedostonimet , viiveen korjaus (loopback-mittaus tai kalibrointisivun latenssi, #117) (#115) (puhdas, testattava); js/take-recorder-worklet.js tallentaa
js/preview-ui.js    "Listen"-palkki reseptikortissa; nupit päivittävät äänen soiton aikana
js/preview-trim.js  "Listen": tasonsovitus (#168): jokainen efekti pedaalin oletusnupeilla oletetaan yhtä kovaksi kuin ohitus (ARVAUS), trimmi kuivan luupin tasoon, enintään ±12 dB (puhdas, testattava)
js/preview-level.js "Listen": mittaa efektin oletusnupeilla offline-renderöintinä kerran ja pitää trimmin muistissa
js/calibration.js   kalibrointi: mittaussuunnitelma (mikä testi millekin nupille), tulostiedosto (bassfxgen.calibration), lookupMeasurement (puhdas, testattava)
js/calibration-dsp.js kalibroinnin testisignaalit ja mittaukset (sweep, taso, särö, kaiku/RT60, modulaatio, kompressio, pitch) (puhdas, testattava)
js/calibration-run.js kalibrointiajo rigillä (oikea tai simuloitu) (puhdas, testattava simuloidulla)
js/calibration-sim.js simuloitu pedaali (lelumallit, EI B2:n ääni) kokeiluun ja testeihin
js/calibration-rig.js oikea rigi: Web Audio (getUserMedia + AudioWorklet) ja Web MIDI, ei testattu laitteella
js/calibration-ui.js calibrate.html-sivu
js/preview-calibrated.js "Listen": korvaa arvauksia kalibrointitiedoston mittauksilla (puhdas, testattava)
js/learn.js         "?"-ohjeet: efektien ja nuppien selitykset data/learn.json:sta, arvon sijainti sanoin (puhdas, testattava) (#107)
js/learn-ui.js      "?"-ikkuna reseptikortissa ja Build-kirjastossa (#107)
js/explain.js       "Why this recipe works": syyt reseptille vain siitä, mitä sovellus tietää (tyylipohja, järjestyssäännöt, sointi, gain-raja); ei lupaa pedaalin ääntä (puhdas, testattava) (#108)
js/librarian.js     kirjastonhoitaja (#98–#100): varmuuskopion kaikki paikat pankeittain, haku ja suodatus, paikka reseptiksi ja generaattorin linkiksi, kahden varmuuskopion vertailu (puhdas, testattava); vain luku
js/librarian-ui.js  librarian.html-sivu (#98–#100): varmuuskopiotiedosto tai luku suoraan pedaalista, avaus generaattoriin, suosikiksi, vertailu
js/practice-tempo.js harjoitusvihje: tyylin tempo ja pedaalin rytmikuvio (68 kuviota manuaalista) siemenestä (#102) (puhdas, testattava)
js/setlist.js       keikan setlistat (#126): kappaleet järjestyksessä, kappaleen nimi ja muistiinpano, oma resepti-kopio, localStorage <pedaali>.setlists (puhdas, testattava)
js/setlist-ui.js    "Setlists"-osio Saved-välilehdellä (#126); "Load into pedal" (#128) kirjoittaa setlistan peräkkäisiin TYHJIIN patcheihin pedal-ui.js:n kautta
js/cue-sheet.js     setlistan "cue sheet" (#127): teksti kaikkine nuppeineen ja tumma PNG lavalle (puhdas, testattava)
js/tabs.js          osiopainikkeet yläpalkissa (Create, Tones, Discover, Saved) ja Pedal-sivupalkki (#89, #124, #152); osio localStorageen, ei osoitteeseen (puhdas logiikka testattava)
js/editor-layout.js Editor-asettelu A (#152): ketjun sovitus tilaan (valittu pedaali vähintään 0.8), inspectorin sarakkeet ja säätimen tyyppi, valinnan siirto (puhdas, testattava)
js/inspector.js     inspector ketjun alla (#152): valitun pedaalin asetukset liukusäätiminä/valintoina nupin oikeilla askelilla, About- ja "Why it works" -välilehdet, nupin selitys
sw.js               service worker (#129): verkko ensin (aina no-cache, joten tavallinen uudelleenlataus näyttää uuden version), välimuisti vain ilman verkkoa
precache.json       tiedostot, jotka sw.js tallentaa offline-käyttöön; tests/precache.test.js vaatii jokaisen js/, css/, data/, icons/ -tiedoston ja HTML-sivun listaan (lisää uusi tiedosto tänne)
manifest.webmanifest, icons/  asennettava sovellus (#129); ikonit tehty kerran icons/icon.svg:stä
js/backup.js        "Back up everything" (#146): yksi tiedosto (bassfxgen.backup v1) kaikesta selaimeen tallennetusta (suosikit, tykkäykset, setlistat, lisäosat molemmille pedaaleille, asetukset, kalibrointi); palautus yhdistää ja noudattaa kummankin laitteen poistoja, asetukset ja kalibrointi vain valittaessa (puhdas, testattava)
js/deletions.js     poistettujen suosikkien ja setlistojen muisti (<pedaali>.deleted), jotta varmuuskopion palautus ei tuo niitä takaisin ja poisto siirtyy laitteelta toiselle (#150) (puhdas, testattava)
js/offline.js       rekisteröi sw.js:n jokaisella sivulla (#129); Offline-merkki, data-needs-network-elementit sanovat "needs a connection", askPersistentStorage() ensimmäisen suosikin jälkeen (#136)
vendor/msplus-kit/  msplus-kit-kirjasto (github.com/onnihanski/msplus-kit, MIT): efektidata (data/<pedaali>/effects.json, rhythms.json),
                    pedaaliprofiilit, säännöt, nuppien askeleet, RNG, jakolinkit. ÄLÄ muokkaa täällä: muutos kirjastoon, tagi,
                    sitten `node scripts/vendor-kit.mjs <tagi>` (tests/vendor.test.js tarkistaa). js/:n tiedostot yllä vievät sen uudelleen.
data/styles.json    tyylipohjat (genre, soittotyyli, sointi)
data/g2four-styles.json  G2 Fourin tyylipohjat (sama muoto)
data/community/     galleriapatchit, yksi tiedosto per patch (patch-<issue>.json); lähetys-Action tekee niistä PR:n
data/community-patches.json  sivun lukema galleriadata (scripts/gallery-build.mjs tekee, ei käsin)
scripts/            GitHub Actionsien Node-skriptit (gallery-submit.mjs, gallery-build.mjs) ja vendor-kit.mjs (kirjaston kopiointi)
.github/            CI (test.yml), galleria-workflowt ja "Submit a patch" -issue-lomake
data/sounds-like.json  "Sounds like" -valmisreseptit pedaaleittain; nimi on kuvaus, alkuperäinen tuote vain inspiredBy-kentässä; aliases tunnistetaan Describe-tilassa
data/effects.json   Zoomin Effects List -PDF:stä luettu lista (sivut, alueet kuten painettu); vain sävykirjaston tarkistukseen, sovellus ei lue sitä
tones/              tutkitut sävyt (TONE_RULES.md, BACKLOG.md), yksi tiedosto per sävy; `node scripts/check-tone.mjs`, sitten `node scripts/build-tones.mjs`
data/tone-library.json  sovelluksen "Tone library" (vain arvioinnin läpäisseet; scripts/build-tones.mjs tekee, ei käsin)
js/tone-library.js  "Tone library": sävyn tarkistus, vertailu toisiin ja reseptiksi muunto (puhdas, testattava)
js/tone-browse.js   Tones-osio: haku ja suodatus, "Fix mud"/"Fix thin" -versiot, kahden sävyn erot, sävyn oma linkki (?tone=<id>#v2/...) (puhdas, testattava)
js/tone-reports.js  pedaaliraportit: miltä sävy kuulosti oikealla pedaalilla (<pedaali>.toneReports), teksti liitettäväksi Claudelle, mukana varmuuskopiossa; vanhenee, jos sävyn asetukset muuttuvat (puhdas, testattava)
js/tone-library-ui.js Tones-osio sivulla: lista ja sävyn sivu (asetukset, vinkit, lähteet, vertailu, raportti)
data/learn.json     "?"-ohjeiden tekstit: luokat, nuppisanasto (merkitys Zoomin PDF:stä omin sanoin, ei kopioitu), source zoom/general/guess (#107)
data/song-tones.json  kappaleet ja bändit: Describe-sanat, match (documented/commonly-cited/rough), source pakollinen ellei rough; vain nimet ja sävysanat, ei sanoituksia
data/tone-words.json  Describe-tilan sanasto (sanat → genre, soittotyyli, sointi, efektit, "no X"); molemmille pedaaleille
data/zoom-b2four-midi.json  Zoomin efekti-ID:t ja nuppien raakaarvot (lähde: thammer/zoom-explorer, MIT; ei Zoomin)
data/pedal-defaults.json  pedaalin omat nuppien oletusarvot (B2 FOUR, MS-60B+; lähde thammer/zoom-explorer, MIT); tee uudelleen `node scripts/pedal-defaults.mjs <kansio>`, älä muokkaa käsin
data/bass-samples/  Listenin bassonuotit (fingers.wav, pick.wav, index.json); tee uudelleen `node scripts/bass-samples.mjs <Black And Blue Basses -kansio>`, kun luuppien nuotit muuttuvat, älä muokkaa käsin
docs/README.md      linkit Zoomin PDF:iin (Effects List, Operation Manual); PDF:iä ei pidetä repossa (päätetty 2026-12-10)
tests/              tests/fixtures/knob-order.json lukitsee nuppien järjestyksen jakolinkkejä varten (älä järjestä nuppeja uudelleen)
                    tests/fixtures/golden-recipes.json lukitsee vanhojen siementen reseptit (uudet valinnat pois päältä = sama tulos);
                    kirjoita uudelleen (node tests/helpers/write-golden.mjs) vain, kun tuloksen muutos on tarkoituksellinen;
                    tests/fixtures/link-corpus.json lukitsee jaettujen linkkien avautumisen (vain lisäyksiä, ei muutoksia)
```

## Data: effects.json

- Efektidata on msplus-kit-kirjastossa (`vendor/msplus-kit/data/<pedaali>/effects.json`). Datan korjaus tehdään
  kirjaston repoon (PR, tagi), sitten tänne `node scripts/vendor-kit.mjs <tagi>`.
- Lähde on AINOA: Zoomin "B2 FOUR Effects List" -PDF (linkki docs/README.md:ssä).
  Älä keksi efektien nimiä, parametreja tai arvoalueita. Jos jokin on epäselvä, kysy käyttäjältä.
- Jokaisella efektillä: `id`, `name` (kuten pedaalin näytöllä), `category`
  (esim. DYNAMICS, FILTER, DRIVE, AMP, PREAMP, MOD, SFX, DELAY, REVERB – käytä PDF:n luokkia),
  `params`: lista, jossa joko `{ name, type: "range", min, max, decimals? }`
  tai `{ name, type: "list", values: [...] }`.
  PDF ei kerro oletusarvoja, joten `default`-kenttää ei käytetä (päätetty).
- Range-nupin askel on 1 (tai 0.1, jos `decimals`), ellei sillä ole `step`, `steps` (osat omilla askelillaan)
  tai `stepsByMode` (viiveen TIME: SHORT 1–599 ms 1 ms:n askelin, LONG 600 ms alkaen 10 ms:n askelin; MODE seuraa TIMEa).
  Askeleet tarkistettu pedaalista (#27), lähde data/zoom-b2four-midi.json.
  Generaattori valitsee arvot itse tyylipohjan tai arvonnan perusteella.
- Tee data ensin pienelle osajoukolle (~10 efektiä), testaa, ja laajenna sitten.

## Pedaalin rajoitukset (säännöt)

- Patchissa enintään 5 efektiä.
- Enintään yksi BASS AMP -efekti ja enintään yksi PEDAL-efekti (manuaali s. 35).
  Manuaali ei rajoita PREAMP-efektien määrää.
- Liian raskas yhdistelmä antaa pedaalissa "PROCESS OVERFLOW" -varoituksen (manuaali s. 36);
  rajoja ei ole dokumentoitu, joten niistä tehdään sääntöjä käyttäjän ilmoitusten mukaan.
- Järjestys oletuksena (PDF:n luokat):
  DYNAMICS → PITCH SHIFT → SYNTH → FILTER → PEDAL → SFX → DRIVE → PREAMP → BASS AMP
  → MODULATION → DELAY → REVERB.
  Sääntö saa poiketa tästä vain, jos tyylipohja sanoo niin.
  Käsin muokattaessa järjestys on vapaa (pedaalissa efektit voi järjestää haluamallaan tavalla,
  B2 manuaali s. 39, G2 s. 38): validateChain(..., { checkOrder: false }) suosikeille ja käsin muokatulle ketjulle (#50).
- PEDAL-efektit jätetään resepteistä pois oletuksena, koska ne tarvitsevat
  ilmaisinpedaalin (ZOOM FP02M, manuaali s. 56). Generaattorin valinta `includePedal`.
- Jos käyttäjä ilmoittaa, ettei pedaali hyväksynyt yhdistelmää, lisää siitä sääntö `rules.js`:ään.
- Generoinnissa gain-tyyppiset nupit (GAIN, DRIVE, FUZZ, SUSTAIN, BOOST, DIST) ovat enintään 25 taustakohinan välttämiseksi
  (`GAIN_CAP` generator.js:ssä, #44). Käsin muokattuna arvo voi olla suurempi.

## Toiminnot (vaihe 1)

1. **Tyylipohja (tila A):** pudotusvalikot
   - Genre (esim. funk, rock, metal, soul/Motown, jazz, reggae, pop, punk)
   - Soittotyyli (sormet, plektra, slap)
   - Sointi (lämmin, kirkas, likainen, pehmeä, tyhjä = ei valintaa)
   Generaattori valitsee `styles.json`-pohjasta ketjun ja arvot, joihin lisätään pieni
   satunnaisvaihtelu, jotta samoilla valinnoilla saa useita versioita.
2. **Arvonta (tila B):** täysin satunnainen, mutta sääntöjen mukainen ketju.
   Valinnaisesti lukitaan yksittäisiä paikkoja ("pidä tämä efekti, arvo muut uudelleen").
3. **Reseptikortti:** paikat 1–5, efektin nimi, luokka ja jokaisen nupin arvo.
   Painike "Copy as text".
4. **Suosikit:** tallennus localStorageen (kääri try/catchiin), nimeäminen ja poisto.
5. **Tuonti/vienti:** suosikit JSON-tiedostona.

## Testattavat asiat

- Ketjussa ei koskaan yli 5 efektiä eikä yli yhtä AMP-efektiä.
- Kaikki parametriarvot ovat effects.json:n min–max-alueella.
- Järjestys noudattaa sääntöjä.
- Sama siemenluku (seed) tuottaa saman reseptin (käytä siemennettävää satunnaislukugeneraattoria).

## EI tässä vaiheessa

- Ei MIDI-yhteyttä pedaaliin, ei SysEx-viestejä.
- Ei efektitiedostojen (ZD2) tai laiteohjelmiston käsittelyä.
- Ei tekoäly-API:a, API-avaimia eikä palvelinta. Vapaan tekstin kuvaus (Describe-tila) toimii pelkällä
  käsin tehdyllä sanastolla selaimessa (käyttäjä päätti 2026-12-08).
  Poikkeus (päätetty 2026-12-11, #166): käyttäjä voi liittää OMAN tekoälynsä ja avaimensa ("Use my AI");
  sivu kutsuu palveluntarjoajaa suoraan selaimesta, ei omaa palvelinta. Sanasto on yhä oletus ja varalla.

## Muistiinpanot vaiheeseen 2 (myöhemmin)

- Suora lähetys pedaaliin Web MIDI API:lla (`navigator.requestMIDIAccess({ sysex: true })`).
- Firefox vaatii Web MIDI:lle sivustokohtaisen lupalisäosan; localhostissa sitä ei pitäisi tarvita.
- B2 Fourin SysEx-protokollaa ei ole virallisesti dokumentoitu. Lähtökohdat:
  github.com/mungewell/zoom-zt2 (issue #64) ja github.com/thammer/zoom-explorer.
- Tunnista laite ensin Identity Request -viestillä `F0 7E 7F 06 01 F7`.
- Varmuuskopioi kaikki patchit ennen kirjoittamista ja kirjoita vain tyhjään paikkaan.
  Sama koskee setlistan latausta (#128): vain saman istunnon varmuuskopion tyhjiksi löytämiin peräkkäisiin patcheihin,
  jokainen luetaan ennen kirjoitusta (oltava yhä tyhjä) ja sen jälkeen (oltava sama). Ei testattu oikealla pedaalilla.
- Ensimmäinen versio (2026-12-08) lähettää reseptin pedaalin valittuun patchiin parametriviesteillä
  (`64 20 00`). AUTO SAVE on oletuksena päällä, joten käyttäjä valitsee ensin patchin, jonka saa ylikirjoittaa.
  Arvaukset (esim. paikkojen järjestys) on merkitty koodiin sanalla GUESS ja issueen #23.
- Lähetys asettaa myös patchin nimen ja tason, jos käyttäjä antaa ne (päätetty 2026-12-08, #32).
  Pedaalista luettu patch avautuu muokattavana reseptinä, mutta ei tallennu suosikiksi automaattisesti (#24).
- Kalibrointisivu (calibrate.html): testiäänet tietokoneen ulostulosta pedaalin INPUT-jakkiin, takaisin B2:n USB-äänenä
  (manuaali s. 6: USB-tallennus otetaan efektien ja DI MODELin jälkeen, ennen master EQ:ta ja -voimakkuutta;
  USB:n kautta pedaaliin lähetetty ääni tulee efektien jälkeen, joten se ei kelpaa testiääneksi). DI MODEL OFF.
  Tulokset ovat suhteessa efekti pois päältä -referenssiin. Ei vielä testattu oikealla pedaalilla.
- Live-tila (korvaa Audition-valinnan): jokainen arvonta ja muokkaus lähtee pedaaliin heti, mutta vain muuttuneet
  parametrit. Uusi efekti paikassa lähettää koko paikan. Pedaalin oma nupin käännös päivittää tiedon; patchin vaihto
  pedaalissa (Program Change) tyhjentää sen, jolloin seuraava muutos lähettää koko reseptin.
