import Nav from "./Nav";
import Hero from "./Hero";
import VibeEngineeringDemo from "./VibeEngineeringDemo";
import WhatIsEngentic from "./WhatIsEngentic";
import DocumentTour from "./DocumentTour";
import WorkspaceTour from "./WorkspaceTour";
import TextToSpaceship from "./TextToSpaceship";
import PartTreeBuildTour from "./PartTreeBuildTour";
import EngenticAI from "./EngenticAI";
import BuildTour from "./BuildTour";
import CadBreak from "./CadBreak";
import PythonSolver from "./PythonSolver";
import StartNow from "./StartNow";
import Community from "./Community";
import Footer from "./Footer";
import { getSessionUserOrNull } from "@/utils/getSessionUser";

export default async function Landing() {
  const session = await getSessionUserOrNull();
  // Where the sign-up buttons go: a signed-in user is sent to their workspace instead of the sign-up page.
  const cta = session
    ? { href: `/workspace/${session.userUsername ?? session.userId}`, label: "Open Engentic" }
    : { href: "/register", label: "Create an Account" };
  return (
    <div className="flex flex-col min-h-screen font-sans bg-white">
      <Nav workspaceHref={session ? cta.href : null} />
      <Hero cta={cta} />
      <VibeEngineeringDemo cta={cta} />
      <WhatIsEngentic />
      <DocumentTour />
      <Community />
      <WorkspaceTour />
      <EngenticAI/>
      <BuildTour />
      <TextToSpaceship />
      <PartTreeBuildTour />
      <CadBreak />
      <PythonSolver />
      <StartNow cta={cta} />
      {!session && (
        <a
          href="/register"
          className="block bg-blue-700 hover:bg-blue-600 transition-colors py-6 text-white text-center"
        >
          <div className="container mx-auto px-6 flex items-center justify-center gap-3 text-lg">
            ENGENTIC licenses are free to learn or for students
            <span className="font-bold text-xl">Start Now →</span>
          </div>
        </a>
      )}
      <Footer />
    </div>
  );
}
