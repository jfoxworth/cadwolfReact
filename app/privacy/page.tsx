import Nav from "@/components/landing/Nav";
import Footer from "@/components/landing/Footer";

export const metadata = { title: "Privacy Policy – Engentic" };

// PLACEHOLDER: replace the text below with the real Privacy Policy before launch.
export default function Page() {
  return (
    <>
      <Nav />
      <main className="bg-white pt-32 pb-20">
        <div className="container mx-auto px-6 max-w-3xl">
          <h1 className="text-4xl font-bold text-gray-900 mb-2">Privacy Policy</h1>
          <p className="text-sm text-gray-500 mb-8">Placeholder text. Replace before launch.</p>
          <p className="text-gray-600 leading-relaxed">
            The Privacy Policy for Engentic has not been written yet.
          </p>

          <h2 className="text-2xl font-bold text-gray-900 mt-10 mb-3">Where AI features send your content</h2>
          <p className="text-gray-600 leading-relaxed">
            When you use an AI feature, your message, the contents of the page you are on, its images, and anything the
            assistant looks up in your documents are sent to the company whose model you chose:
          </p>
          <ul className="list-disc pl-6 mt-3 text-gray-600 leading-relaxed">
            <li>Claude: Anthropic</li>
            <li>OpenAI: OpenAI</li>
            <li>Google: Google</li>
            <li>xAI: xAI</li>
            <li>DeepSeek: Fireworks AI, which runs the DeepSeek model in the United States. Nothing is sent to DeepSeek.</li>
          </ul>
          <p className="text-gray-600 leading-relaxed mt-3">
            Document search sends your search text and document text to Voyage AI. We may also record AI requests and
            replies, including document contents, in LangSmith (LangChain) to find and fix problems.
          </p>

          <h2 className="text-2xl font-bold text-gray-900 mt-10 mb-3">What we keep after you delete your account</h2>
          <p className="text-gray-600 leading-relaxed">
            Deleting your account removes your documents, datasets, images, comments, sign-in details and sharing. We
            keep our records of AI credits you bought or were given and of the AI credits you used: the date, which
            model ran, how much it used, what it cost, and the amount of each purchase. They hold no document text and
            no name or email address, only the number your account had. We keep them so that we can show what was
            charged if a charge is ever questioned, and for our accounting.
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}
