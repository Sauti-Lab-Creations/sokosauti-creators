# Creator Hub Connect

This  a new project but it is connected deeper with the sokosauti project ..

Now creat for me a creator app that follows the layoout of the picture i have uploaded. Now when the creator clicks the + button the creator can create a by uploading a photo, reel or video. In the homepage for reels and video the reel cards, and video cards can play the trailers of the video but for some to engage with the reel or video the creator will need to click and open and the creator can like, comment and share ...now in the collaborations sections i want you to understand something deeper here







[We are building the infrastructure for Africa’s creator economy.



















A platform where:







• Brands discover verified, ethical digital creators







• Every creator profile shows real metrics, past collaborations, and performance







• Businesses can book creators directly—no friction, no guesswork



















From campaign idea → to execution → to results… all in one place.



















Here’s how it works:



















Brands:







Upload deliverables → track progress → review content → approve → pay → launch ads → monitor performance → drive conversions.



















Creators:







Own your profile → set your rates → accept or decline collaborations → upload deliverables → build your portfolio → grow your brand.



















Everything is connected. Everything is transparent. Everything is measurable.



















No middle chaos. Just clean, powerful collaboration.



















Because the future isn’t just about marketing.







It’s about trust, ownership, and efficiency.]







Now businesses bookings will happen on the creators market place, we are going to list creators profiles which its in the sokosauti marketing platform not here in creators platform. Now in the collaborations button i just want creators to be able to do this Own their your profile which they have already created→ set your rates → accept or decline collaborations → upload deliverables → build your portfolio → grow your brand. Now in the account profile  create something creative that will showcases creators metric such as followers  .now i think i have given you the works of the buttons in bottom screen. This should be end to end from front end to backend remember this platform is for all types of creators  and remember to include our logo  let me upload it for as the third picture.Now when the user get collab brief from the brand and he or she works on it and uploads the content depending on the type of content our system should retreive the name of the brand frome the sokosauti marketing platform(i will give it access) so that when the user uploads the content here on creators hub it will tag the brand and creators as the content is posted while on the other end in the soko sautis marketing platform we will pull the content to the collaborations  section in the digital creators marketing plaace so that now the brand can launch the campaign on all other social media channels from the sokosauti marketing platform not the creators platform and the creators content can now go into portfolia. This is in the collaborations button still. Now content uploaded by creators in the homepage should not be available to download and in the profile section a creators can delete the content that he has been uploading and make sure that only creators who want to monetize their content are the ones to join this platform.The collaborations section should distuinguish the content of the creator uploaded on the homepage and content uploaded for the purpose of collaboration if its for the purpose of collaboration the from the collabons the user will be able to tag the brand name that the creator is collaborating with from the booking so that the post appears as a collaboration in homepage of the creators platform but in the other end the content goes to collaboration so the the brand in the sokosauti marketing platform in the digital creators feature can review the content and publish it on other social media channels..Collabs feature is what connects brands from the sokosauti marketing platform to the collabs feature inthe sokosauti creators platform.Here is what brands will be doing on the other ends



[Brands discover verified, ethical digital creators



Upload deliverables → track progress → review content → approve → pay → launch ads → monitor performance → drive conversions.



So collab feature should enable creators to receive this data from the sokosauti marketing platform)

As i told you earlier in the sokosauti marketing platform end it will be pulling data from the creators end eg lets a creator decides to list and verify his or own profile by clicking get verified and pays 25 usd  si that the creator may receive a verification blue badge and after she receives the blue badge the creator automatically receives a standardcreator subscription on the creators hub end in the account profile section....

Now in the homepage let the algorthm arrange the photo, video  and visuals cards vertically but it can be a mix of 3 cards..this a more like a digital library box of creators who are showcasing very creative work.

Again i told this projects are connected but only through apis so the creator hub should a differ project but the domain will creators.sokosauti.com which is a subdomain of sokosauti.com

This project was first built with [Lovable](https://lovable.dev). It is now published from this repository.

**Live app**: https://creators.sokosauti.com

## How it is hosted

- The app is a Cloudflare Worker named `sokosauti-creators` (`wrangler.jsonc`). Data, sign-in and uploaded files are in the app's own Supabase project.
- Publishing is the GitHub workflow `.github/workflows/deploy.yml`. A change is live once that workflow's deploy step has run on its commit.
- Until the domain moves to the Worker (`docs/migration/02-runbook.md`, step P4.7), the workflow updates only the Worker's `workers.dev` address.
- The Worker's secrets are the names in `.dev.vars.example`. Set each one with `wrangler secret put <NAME>`.
- `AGENTS.md` has the rules for working in this repository. `docs/migration/` has the move off Lovable, step by step.

## Development

You need [Bun](https://bun.sh) and Node.js.

```sh
git clone <this-repository-url>
cd <repository-name>
bun install
bun run dev
```

- `bun run dev` serves the app on port 8080. Server secrets for it go in `.env.local`, which is not committed.
- `bun run preview:worker` runs the built Worker locally. Copy `.dev.vars.example` to `.dev.vars` for its secrets.
- `bun run build` builds the Worker. `bun run deploy:dry-run` checks the build without publishing.
- `bunx tsc --noEmit` checks the types. `bunx vitest@5.1.2 run <files>` runs tests.
- `bun run assets:check` checks the logo files under `public/__l5e/`. `bun run assets:fetch` downloads them (`scripts/fetch-lovable-assets.mjs`).
