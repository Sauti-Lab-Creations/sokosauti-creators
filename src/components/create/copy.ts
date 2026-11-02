// Every string the create flow shows, from the + button to the handoff (spec S0 to S12 and S17,
// plus the file and booking checks in 4.3 and 4.5). Keys follow the spec; `{name}` marks a
// variable, filled by `t(key, vars)`. P1 ships English only; Swahili (`sw`) arrives in P1.5 after a
// translator review. tests/create/copy.test.ts checks every `t("...")` in src/components/create
// and src/lib/create against this file, placeholders included. The caption contest (P1b) is not
// built, so its strings are not here yet.
import { kindLabel as vocabLabel, kindNoun as vocabNoun } from "@/lib/vocabulary";
import type { PostKind } from "./types";

const en = {
  // S0. The + button
  "fab.a11y": "Create",

  // S1. Launcher
  "launcher.title": "Create",
  "launcher.close.a11y": "Close",
  "launcher.upload.title": "Upload",
  "launcher.upload.sub": "Photos or a video from your phone",
  "launcher.upload.a11y": "Upload photos or a video",
  "launcher.record.title": "Record",
  "launcher.record.sub": "Film a video",
  "launcher.record.a11y": "Record a video with your camera",
  "launcher.photo.title": "Take photo",
  "launcher.photo.sub": "Snap a photo",
  "launcher.photo.a11y": "Take a photo with your camera",
  "launcher.brand.eyebrow": "BRAND WORK",
  "launcher.brand.item": "{type} for {brand}",
  "launcher.brand.meta": "{code} · {left} of {count} left",
  "launcher.brand.a11y": "{type} for {brand}, campaign {code}, {left} of {count} left",
  "launcher.brand.more": "See all in Collabs",
  "launcher.signedOut.title": "Post on SokoSauti",
  "launcher.signedOut.body": "Sign in to share photos, videos and reels, and get booked by brands.",
  "launcher.signedOut.cta": "Sign in",
  "card.chooseAnother": "Choose another",
  "banner.camera":
    "Android closed SokoSauti while your camera was open. If your clip saved, tap Upload to find it.",
  "banner.picker": "Android closed SokoSauti to free up memory. Pick your media again.",
  "banner.dismiss.a11y": "Dismiss",
  "hint.camera":
    "Camera didn't open? Allow Chrome to use the camera in Settings › Apps › Chrome › Permissions.",

  // S3. Composer: reading
  "reading.video": "Getting your video ready…",
  "reading.photos": "Opening {n} photos…",

  // S4. Mixed selection dialog
  "mixed.title": "Photos or a video?",
  "mixed.body": "A post can have up to 10 photos or one video.",
  "mixed.useVideo": "Use the video",
  "mixed.usePhotos": "Use {n} photos",
  "mixed.usePhoto": "Use the photo",

  // S5. Composer: app bar
  "composer.back.a11y": "Back",
  "title.reel": "New video",
  "title.video": "New reel",
  "title.photo": "New photo",
  "title.photos": "{n} photos",
  "title.collab": "{type} for {brand}",
  "title.a11y": "Post type: {type}. Change",
  "title.top.a11y": "Back to the top",
  // The hidden post title when the caption is empty (spec 4.4). It never says "by you".
  "title.auto": "{type} by {name}",
  "title.autoNoName": "{type} on SokoSauti",

  // S5. Collab brief card
  "brief.eyebrow": "BOOKED VIA SOKOSAUTI",
  "brief.line": "{type} for {brand}",
  "brief.meta": "{code} · Shows “Paid partnership” with {pair}",
  "brief.unfunded": "{brand} hasn't funded this booking yet. You can deliver once it's paid.",
  "brief.back": "Back to Collabs",
  "brief.sameFile": "What you post is what {brand} receives, looks and crop included.",

  // S5. Stage
  "stage.meta": "{duration} · {size}",
  "stage.cover": "Cover",
  "stage.adjust": "Adjust",
  "stage.aspect": "{aspect}",
  "stage.aspect.a11y": "Photo shape: {aspect}. Change",
  "stage.aspect.gif.a11y": "Photo shape: {aspect}, the GIF's own",
  "aspect.gif": "GIFs post as they are, so the post keeps the GIF's shape.",
  "stage.count": "{i}/{n}",
  "stage.dest.home": "Home feed",
  "stage.dest.videos": "Reels tab",
  // create-v3 5.7: the stage's chip while Sound is off.
  "stage.muted": "Sound off",
  "stage.noPreview": "Preview not available",
  "stage.a11y": "Preview your {kind}. Double-tap to see it full screen",
  "stage.slide.a11y": "Photo {i} of {n}",

  // S5. Stage notes
  // Home's card fills with the media and trims what is taller than 4:5 or wider than 1.91:1 (owner,
  // 1 Nov 2026, "B Instagram 4:5"); the stage frames the part it shows. The post keeps all of it.
  "note.videoPart": "Home shows this part of your video. Tap Full on the post to see all of it.",
  // Crop is how a creator chooses the part, and it cuts the post itself: the post keeps only the
  // crop (no focal point is stored; owner question).
  "note.photoPart":
    "Home shows this part. Tap the post to see all of it. Tap Crop to choose the part; the post keeps only that part.",
  // FEED_FRAMES off (the rollback): Home has no Full chip, so the old words.
  "note.reelCrop.legacy":
    "The home feed shows a 4:5 crop of your video. Tap to see the full frame.",
  "note.carouselShape":
    "Home shows each photo in photo 1's shape ({ratio}), the part in the frame. Tap the post to see all of it. Crop keeps only the part you choose.",
  "note.gifShape":
    "GIFs post as they are, so Home shows the middle of photo {i} in photo 1's shape.",
  // A GIF alone taller than 4:5 or wider than 1.91:1: Home trims it too, and it can't be cropped.
  "note.gifPart": "GIFs post as they are. Home shows this part. Tap the post to see all of it.",
  "note.videoLandscape": "Reels shows a wide reel whole, across the width of the screen.",
  "note.photoBlack":
    "This photo looks completely black. If that's not right, choose another photo.",
  // FEED_FRAMES off (the rollback): Original cuts a photo past Home's limits to them.
  "note.photoCrop":
    "Some of this photo is outside the feed frame. Tap Adjust to choose what shows.",
  // The one cut at Original: the creator's own crop, made in Crop after choosing Original. Home
  // shows all of the crop; what is lost is the rest of the photo, in the post itself.
  "note.photoCut":
    "You cropped this photo: the post keeps only this part. Tap Reset in Crop to post all of it.",
  // create-v3 5.7 (VIDEO_TRIM): the over-90 s note's action, and a trim that made a Reel.
  "note.trimToReel": "Trim to 1:30",
  "note.trimToReel.a11y": "Trim to 1:30 so it posts as a Reel",
  "note.trimmedReel": "Trimmed to {duration}, so this posts as a Reel on Home.",
  "note.partial": "{n} files couldn't be used ({reason}).",
  "note.partial.one": "One file couldn't be used ({reason}).",
  "note.max10": "Up to 10 photos per post. We kept the first 10.",
  "note.oneVideo": "One video per post. We kept the first one.",
  "note.gif": "GIFs post as they are.",
  "note.switched": "Switched to {type} for {brand}'s brief.",
  "reason.heic": "HEIC",
  "reason.cantOpen": "couldn't open",

  // S5. Carousel strip
  "strip.remove.a11y": "Remove photo {i}",
  "strip.add.a11y": "Add photos",
  "strip.moveEarlier": "Move photo {i} earlier",
  "strip.moveLater": "Move photo {i} later",
  "strip.moved": "Photo {i} is now photo {j} of {n}",

  // S5. Caption
  "caption.placeholder": "Write a caption…",
  "caption.counter": "{count} / 2,000",
  "caption.a11y": "Caption",
  "caption.linkError": "Links can't be posted. Remove “{match}” to post.",

  // S5. Settings: topic
  "topic.eyebrow": "TOPIC",
  "topic.a11y": "Topic",
  "topic.help.on": "Brands searching {topic} will find this faster.",
  "topic.help.off": "Pick a topic so the right brands find this.",

  // S5. Settings: location (shown while LOCATION_ENABLED)
  "location.label": "Location",
  "location.add": "Add",
  "location.other": "Other…",
  "location.placeholder": "Town or neighbourhood",
  "location.clear.a11y": "Remove location",

  // S5. Settings: paid partnership
  "paid.label": "Brand deal",
  "paid.sub.off": "Turn on if a brand paid you or sent you something outside SokoSauti.",
  "paid.sub.on": "Shows “Brand deal · {brand}” on your post",
  "paid.brand": "Brand name",
  "paid.locked": "{pair}",
  "paid.lockedSub": "Paid partnership · Booked on SokoSauti · {code}",
  "paid.missing": "Add the brand's name, or turn off Brand deal.",
  "field.linkError": "Links can't be posted here.",

  // S5. Footer
  "footer.public": "Public · Anyone on SokoSauti can see this",
  "footer.guidelines":
    "No sexual, nude or adult content. Posts that break our guidelines are removed.",
  "footer.guidelinesLink": "Guidelines",

  // S5. Action bar
  "post.photo": "Post photo",
  "post.photos": "Post {n} photos",
  "post.reel": "Post video",
  "post.video": "Post reel",
  "post.collab": "Deliver to {brand}",
  "post.preparing": "Preparing…",
  "acc.at": "@",
  "acc.at.a11y": "Insert @ mention",
  "acc.hash": "#",
  "acc.hash.a11y": "Insert hashtag",
  "data.line": "{size} · uses mobile data",
  // A trim or Sound off: the size is worked out from the kept length (create-v3 5.7).
  "data.line.about": "About {size} · uses mobile data",
  "data.wait": "Wait for Wi-Fi",

  // S5 states
  "empty.title": "Choose your {kind}",
  "empty.sub": "{brand} booked a {kind} · {code}",
  "nopreview.title": "Preview isn't available on this phone",
  "nopreview.sub": "Your video will still post normally.",
  "restored.note": "We kept your caption from last time.",
  "restored.clear": "Clear",

  // S6. Type menu
  "type.menu.a11y": "Post type",
  "type.reel": "Video",
  "type.reel.sub": "Home feed · any length",
  // create-v3 5.7: the disabled Reel row's trailing button.
  "type.reel.trim": "Trim to 1:30",
  "type.reel.trim.a11y": "Trim to 1:30 so it posts as a Reel",
  "type.video": "Reel",
  "type.video.sub": "Reels tab · full screen",
  "type.photo": "Photo",
  "type.photo.sub": "Home feed · up to 10 photos",
  "type.replace": "Choose different media",

  // S7. Aspect menu and Adjust
  "aspect.menu.a11y": "Photo shape",
  "aspect.45": "4:5",
  "aspect.45.sub": "Portrait · crops each photo to 4:5",
  "aspect.11": "1:1",
  "aspect.11.sub": "Square · crops each photo",
  "aspect.orig": "Original",
  // Choosing Original drops every crop; only a crop made at Original afterwards cuts (note.photoCut).
  "aspect.orig.sub": "Keeps the whole photo, unless you crop it",
  "aspect.orig.subCarousel":
    "Keeps every photo whole, unless you crop it; Home shows photo 1's shape ({ratio})",
  // FEED_FRAMES off (the rollback): Original cuts a photo past Home's limits, so the old line.
  "aspect.orig.sub.legacy": "Your photo's own shape, within Home's limits",
  "adjust.title": "Adjust",
  "adjust.done": "Done",
  "adjust.reset": "Reset",
  "adjust.controls.a11y": "Move and zoom the photo",
  "adjust.up": "Move up",
  "adjust.down": "Move down",
  "adjust.left": "Move left",
  "adjust.right": "Move right",
  "adjust.zoomIn": "Zoom in",
  "adjust.zoomOut": "Zoom out",
  "adjust.slide.a11y": "Adjust photo {i} of {n}",

  // create-v3 5.2. The tools row under the stage
  "tools.a11y": "Edit tools",
  "tools.looks": "Looks",
  "tools.light": "Light",
  "tools.crop": "Crop",
  "tools.preview": "Preview",
  "tools.cover": "Cover",
  "tools.look.a11y": "Looks: {name}",
  "tools.changed.a11y": "{tool}, changed",
  "tools.gif": "GIFs post as they are, so they can't be edited.",
  "tools.trim": "Trim",
  "tools.sound": "Sound",
  // "Why are some video tools missing?" (create-v3 5.2), one body by reason.
  "tools.fewer.a11y": "Why are some video tools missing?",
  "tools.fewer.title": "Video tools on this phone",
  "tools.fewer.noStorage":
    "This phone's browser can't save a video while it's being edited, so Trim and Sound aren't available. Your video still posts normally.",
  "tools.fewer.lowSpace":
    "Your phone is nearly full, so Trim and Sound aren't available for this video. Free up {size} to use them.",
  "tools.fewer.unsupported":
    "This video's format can't be trimmed on this phone. It still posts normally.",
  "tools.fewer.ok": "OK",

  // create-v3 5.3. The Edit layer
  "edit.title": "Edit",
  "edit.title.slide": "Edit · photo {i} of {n}",
  "edit.title.reel": "Edit reel",
  "edit.title.video": "Edit video",
  "edit.back.a11y": "Done editing",
  "edit.done": "Done",
  "edit.compare.a11y": "Show the original",
  "edit.before": "Original",
  "edit.showingOriginal": "Showing the original",
  "edit.showingEdit": "Showing your edit",
  "edit.hold": "Press and hold to see the original",
  "edit.slides.a11y": "Photo to edit",
  "edit.slide.a11y": "Photo {i} of {n}",
  "edit.tabs.a11y": "Edit",
  "edit.tab.looks": "Looks",
  "edit.tab.light": "Light",
  "edit.tab.crop": "Crop",
  "edit.tab.trim": "Trim",
  "edit.tab.sound": "Sound",

  // create-v3 5.4. Looks (names are the same in every language)
  "looks.a11y": "Looks",
  "looks.applied": "{name} look applied",
  "look.item.a11y": "{name}: {hint}",
  "look.original": "Original",
  "look.original.hint": "No look",
  "look.jua.hint": "Warm and bright",
  "look.pwani.hint": "Airy coast light",
  "look.soko.hint": "Bold market colour",
  "look.machweo.hint": "Golden sunset",
  "look.kahawa.hint": "Warm matte",
  "look.mvua.hint": "Soft and cool",
  "look.usiku.hint": "Moody night",
  "look.kivuli.hint": "Black and white",
  "looks.strength": "Strength",
  "looks.strength.value": "{n}%",
  "looks.strength.vt": "{n} percent",
  "looks.allPhotos": "Applies to all {n} photos",

  // create-v3 5.5. Light
  "light.a11y": "Light",
  "light.brightness": "Brightness",
  "light.contrast": "Contrast",
  "light.saturation": "Saturation",
  "light.warmth": "Warmth",
  "light.fade": "Fade",
  "light.vignette": "Vignette",
  "light.changed": "{tool} {value}",
  "light.vt": "{tool} {value}",
  "light.plus": "plus {n}",
  "light.minus": "minus {n}",
  "light.reset.vt": "{tool} reset",
  "light.reset": "Reset light",

  // create-v3 5.6. Crop and rotate
  "crop.shape.a11y": "Photo shape",
  "crop.shapeAll": "The shape applies to every photo in this post.",
  // The window is Home's frame (R), centred where Home's card centres it. Moving it crops the photo:
  // the post then keeps only the part in the window (`crop.cut`).
  "crop.whole":
    "Not cropped: Home shows this frame. Drag or pinch to crop, and the post keeps only that part.",
  "crop.cut": "Cropped: the post keeps only the part in the frame.",
  "crop.rotate": "Rotate",
  "crop.rotate.a11y": "Rotate photo {i} a quarter turn clockwise",
  "crop.reset": "Reset",
  "crop.reset.a11y": "Reset the crop and rotation of photo {i}",

  // create-v3 5.7. Trim
  "trim.a11y": "Trim",
  "trim.range": "{start} – {end} · {length} selected",
  "trim.dest.reel": "Posts as a Reel on Home",
  "trim.dest.video": "Posts as a Video in the Videos tab",
  "trim.start.a11y": "Start",
  "trim.end.a11y": "End",
  "trim.vt": "{handle} {n} seconds",
  "trim.earlierCut": "Earlier cut",
  "trim.laterCut": "Later cut",
  "trim.endEarlier": "−0.1 s",
  "trim.endLater": "+0.1 s",
  "trim.endEarlier.a11y": "End 0.1 seconds earlier",
  "trim.endLater.a11y": "End 0.1 seconds later",
  "trim.snapped": "Starts at {time}, the nearest clean cut.",
  "trim.min": "Keep at least 1 second.",
  "trim.reelMax": "Reels are 90 seconds or less.",
  "trim.reset": "Reset",

  // create-v3 5.7. Sound
  "sound.original": "Original sound",
  "sound.on": "Your video posts with its sound.",
  "sound.off": "Your video posts with no sound.",
  "sound.none": "This video has no sound.",

  // S8. Cover picker
  "cover.title": "Cover",
  "cover.hint": "Drag to choose your cover",
  "cover.done": "Done",
  "cover.a11y": "Cover at {time}",
  "cover.profile": "On your profile",

  // The part Home shows, framed over the whole media on the stage, the cover picker and the full
  // preview (owner, 1 Nov 2026).
  "frame.home": "Home shows this part",

  // S9. Full preview
  "preview.a11y": "Full-screen preview",
  // FEED_FRAMES off (the rollback): the one pill the preview had before.
  "preview.feedView": "Feed view",
  "preview.feedView.a11y": "Show what the home feed shows",
  "preview.videosView": "Reels view",
  "preview.videosView.a11y": "Show how the Reels tab plays it",
  "preview.clean": "Clean",
  "preview.noCaption": "Your caption",
  "preview.close.a11y": "Close preview",
  "preview.soundOn.a11y": "Turn sound on",
  "preview.soundOff.a11y": "Turn sound off",

  // S10. Discard sheet
  "discard.title": "Discard this post?",
  "discard.body": "Your {kind} and caption will be lost.",
  "discard.discard": "Discard",
  "discard.keep": "Keep editing",

  // S11. First-post acknowledgement
  "ack.title": "Before your first post",
  "ack.body":
    "SokoSauti is for adults 18 and over. No sexual, nude or adult content. Posts that break our guidelines are removed and can lead to your account being suspended.",
  "ack.guidelines": "Guidelines",
  "ack.ok": "I understand",

  // S17. Snackbar
  "snack.removed": "Photo removed",
  "snack.shape": "Every photo now uses photo 1's shape.",
  "snack.undo": "Undo",

  // 4.3. A pick that doesn't fit the booking
  "mismatch.title": "{brand} booked a {kind}",
  "mismatch.body.reel": "Choose a video.",
  "mismatch.body.video": "Choose a video.",
  "mismatch.body.photo": "Choose up to 10 photos.",

  // 4.5. Files the phone can't use
  "rej.unknown.title": "SokoSauti can't use this file",
  "rej.unknown.body": "Choose a JPG, PNG or WebP photo, or an MP4, MOV or WebM video.",
  "rej.format.title": "This video format ({ext}) isn't supported yet",
  "rej.format.body": "Open it in your gallery or editor, save it as MP4, then choose it again.",
  "rej.heic.title": "This photo is in HEIC format",
  "rej.heic.body":
    "Android can't show it in SokoSauti yet. In your camera settings, turn off High efficiency pictures, or choose another photo.",
  "rej.bigVideo.title": "This video is too large ({size})",
  "rej.bigVideo.body":
    "The limit is {limit}. Export it at 1080p in your editor, then choose it again.",
  "rej.bigPhoto.title": "This photo is too large to open on this phone",
  "rej.bigPhoto.body": "Choose another photo.",
  "rej.short.title": "This video is too short",
  "rej.short.body": "Videos need at least 1 second.",
  "rej.unreadable.title": "We couldn't open this file",
  "rej.unreadable.body": "Try exporting it again from your gallery or video editor.",
  "rej.gif.title": "This GIF is too large",
  "rej.gif.body": "GIFs can be up to 8 MB.",
} as const;

export type CreateCopyKey = keyof typeof en;

/** Values for `{name}` placeholders. Numbers are formatted for en-KE ("1,812", "12.4"). */
export type CopyVars = Record<string, string | number>;

/**
 * Swahili drafts, for the P1.5 translator pass to check before they are shown: the app shows English
 * only until then (`t` reads `en`).
 * - The lines the 1 Nov 2026 rename changed (reels-rename SPEC 10.1) and the notes of Home's 4:5 rule
 *   of the same day (`note.videoPart`, `note.photoPart`, `note.gifPart`, `frame.home`, the carousel,
 *   GIF, crop and Crop lines). The kind and place words themselves are in src/lib/vocabulary.ts.
 * - v3b's Trim and Sound lines (spec 8.1 marks them [sw]). Look names and "−0.1 s" read the same in
 *   both languages.
 */
const sw: Partial<Record<CreateCopyKey, string>> = {
  "launcher.record.sub": "Rekodi video",
  "launcher.signedOut.body":
    "Ingia ili ushiriki picha, video na reel, na upate kazi kutoka kwa chapa.",
  "title.reel": "Video mpya",
  "title.video": "Reel mpya",
  "stage.dest.home": "Home",
  "stage.dest.videos": "Kichupo cha Reels",
  "note.videoPart":
    "Home inaonyesha sehemu hii ya video yako. Gusa Full kwenye chapisho kuiona yote.",
  "note.photoPart":
    "Home inaonyesha sehemu hii. Gusa chapisho kuiona yote. Gusa Crop kuchagua sehemu; chapisho kinabaki na sehemu hiyo tu.",
  "note.carouselShape":
    "Home inaonyesha kila picha kwa umbo la picha ya 1 ({ratio}), sehemu iliyo ndani ya fremu. Gusa chapisho kuiona yote. Crop inabaki na sehemu unayochagua tu.",
  "note.photoCut":
    "Umekata picha hii: chapisho kinabaki na sehemu hii tu. Gusa Reset kwenye Crop kuchapisha yote.",
  "frame.home": "Home inaonyesha sehemu hii",
  "crop.whole":
    "Haijakatwa: Home inaonyesha fremu hii. Buruta au bana kukata, na chapisho kinabaki na sehemu hiyo tu.",
  "crop.cut": "Imekatwa: chapisho kinabaki na sehemu iliyo ndani ya fremu tu.",
  "note.reelCrop.legacy": "Home inaonyesha sehemu ya 4:5 ya video yako. Gusa kuona fremu nzima.",
  "note.gifShape":
    "GIF huchapishwa kama zilivyo, kwa hivyo Home inaonyesha katikati ya picha {i} kwa umbo la picha ya 1.",
  "note.gifPart":
    "GIF huchapishwa kama zilivyo. Home inaonyesha sehemu hii. Gusa chapisho kuiona yote.",
  "note.videoLandscape": "Reels inaonyesha reel pana yote, kwa upana wote wa skrini.",
  "post.reel": "Chapisha video",
  "post.video": "Chapisha reel",
  "type.reel": "Video",
  "type.reel.sub": "Home · urefu wowote",
  "type.video": "Reel",
  "type.video.sub": "Kichupo cha Reels · skrini nzima",
  "aspect.45.sub": "Wima · hukata kila picha kuwa 4:5",
  "preview.videosView": "Mwonekano wa Reels",
  "preview.videosView.a11y": "Onyesha jinsi kichupo cha Reels kinavyoicheza",
  "mismatch.body.reel": "Chagua video.",
  "mismatch.body.video": "Chagua video.",
  "stage.muted": "Sauti imezimwa",
  "note.trimToReel": "Kata hadi 1:30",
  "note.trimToReel.a11y": "Kata hadi 1:30 ili ichapishwe kama Reel",
  "note.trimmedReel": "Imekatwa hadi {duration}, kwa hivyo itachapishwa kama Reel kwenye Home.",
  "data.line.about": "Takriban {size} · inatumia data ya simu",
  "type.reel.trim": "Kata hadi 1:30",
  "type.reel.trim.a11y": "Kata hadi 1:30 ili ichapishwe kama Reel",
  "tools.trim": "Kata",
  "tools.sound": "Sauti",
  "tools.fewer.a11y": "Kwa nini baadhi ya zana za video hazipo?",
  "tools.fewer.title": "Zana za video kwenye simu hii",
  "tools.fewer.noStorage":
    "Kivinjari cha simu hii hakiwezi kuhifadhi video wakati inahaririwa, kwa hivyo Kata na Sauti hazipatikani. Video yako bado itachapishwa kama kawaida.",
  "tools.fewer.lowSpace":
    "Simu yako karibu imejaa, kwa hivyo Kata na Sauti hazipatikani kwa video hii. Futa {size} ili uzitumie.",
  "tools.fewer.unsupported":
    "Muundo wa video hii hauwezi kukatwa kwenye simu hii. Bado itachapishwa kama kawaida.",
  "tools.fewer.ok": "Sawa",
  "edit.title.reel": "Hariri reel",
  "edit.title.video": "Hariri video",
  "edit.tab.trim": "Kata",
  "edit.tab.sound": "Sauti",
  "trim.a11y": "Kata",
  "trim.range": "{start} – {end} · {length} zimechaguliwa",
  "trim.dest.reel": "Itachapishwa kama Reel kwenye Home",
  "trim.dest.video": "Itachapishwa kama Video kwenye kichupo cha Videos",
  "trim.start.a11y": "Mwanzo",
  "trim.end.a11y": "Mwisho",
  "trim.vt": "{handle} sekunde {n}",
  "trim.earlierCut": "Kato la awali",
  "trim.laterCut": "Kato linalofuata",
  "trim.endEarlier": "−0.1 s",
  "trim.endLater": "+0.1 s",
  "trim.endEarlier.a11y": "Maliza sekunde 0.1 mapema",
  "trim.endLater.a11y": "Maliza sekunde 0.1 baadaye",
  "trim.snapped": "Inaanza {time}, kato safi lililo karibu zaidi.",
  "trim.min": "Acha angalau sekunde 1.",
  "trim.reelMax": "Reels ni sekunde 90 au chini.",
  "trim.reset": "Weka upya",
  "sound.original": "Sauti asili",
  "sound.on": "Video yako itachapishwa pamoja na sauti yake.",
  "sound.off": "Video yako itachapishwa bila sauti.",
  "sound.none": "Video hii haina sauti.",
};

export const createCopy: {
  en: Record<CreateCopyKey, string>;
  sw?: Partial<Record<CreateCopyKey, string>>;
} = { en, sw };

const NUMBER = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 1 });

/** Fills `{name}` placeholders. An unknown placeholder is left as written. */
export function fill(text: string, vars?: CopyVars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = vars[name];
    if (v === undefined) return whole;
    return typeof v === "number" ? NUMBER.format(v) : v;
  });
}

/** The `{name}` placeholders a string expects, in order. */
export function placeholders(text: string): string[] {
  return Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]);
}

/** The English string for `key`, with its placeholders filled. */
export function t(key: CreateCopyKey, vars?: CopyVars): string {
  return fill(createCopy.en[key], vars);
}

/**
 * A megabyte for display: 1,000,000 bytes, as Android's Files and Gallery count, so a creator can
 * match the number to their phone. Limits (src/lib/media/limits.ts) keep their own units.
 */
const MB = 1_000_000;

/** A whole number for display: "1,812". */
export function formatCount(n: number): string {
  return Math.round(n).toLocaleString("en-KE");
}

/** Megabytes as a bare number for "{sent} of {total} MB": "12.4", "31", "0.6". */
export function formatMB(bytes: number): string {
  return NUMBER.format(Math.max(0, bytes) / MB);
}

/** A file size: "38 MB" at 10 MB and over, "4.2 MB" below. */
export function formatSize(bytes: number): string {
  const mb = Math.max(0, bytes) / MB;
  return `${mb >= 10 ? formatCount(mb) : NUMBER.format(mb)} MB`;
}

/** A duration: "0:47", "2:14", "1:02:03". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** Cuts text to `max` characters with "…" (a brand name in a title or button: 18). */
export function truncate(text: string, max: number): string {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max).join("").trimEnd()}…` : chars.join("");
}

/**
 * A kind's label, from src/lib/vocabulary.ts: "Video" (stored Reel, on Home), "Reel" (stored Video,
 * in the Reels tab), "Photo", or "Post" for a booking's post deliverable.
 */
export function kindLabel(kind: PostKind | "Post"): string {
  return vocabLabel(kind);
}

/** A kind as a noun inside a sentence: "video", "reel", "photo", or "4 photos" for a carousel. */
export function kindNoun(kind: PostKind, photos = 1): string {
  return vocabNoun(kind, photos);
}
