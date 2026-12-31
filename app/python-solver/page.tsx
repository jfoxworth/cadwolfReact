import Nav from "@/components/landing/Nav";
import Footer from "@/components/landing/Footer";

export const metadata = { title: "Python Solver – Engentic" };

const PYPI_URL = "https://pypi.org/project/engentic-solver/";

function Code({ children }: { children: string }) {
  return (
    <pre className="bg-gray-900 text-gray-100 rounded-lg px-4 py-3 text-sm overflow-x-auto my-3">
      <code>{children}</code>
    </pre>
  );
}

export default function Page() {
  return (
    <>
      <Nav />
      <main className="bg-white pt-32 pb-20">
        <div className="container mx-auto px-6 max-w-3xl text-gray-700 leading-relaxed">
          <h1 className="text-4xl font-bold text-gray-900 mb-3">The Python Solver</h1>
          <p className="text-lg text-gray-600 mb-10">
            A small program that runs on your own computer and solves your documents there, so the heavy work stays out of
            your browser.
          </p>

          <h2 className="text-2xl font-semibold text-gray-900 mb-3">What it is</h2>
          <p className="mb-3">
            Engentic normally solves a document inside your browser. That is fast for most documents, but a browser has
            little memory and one core to work with. A very large dataset, a big matrix or a long vector can make it slow
            or stop it.
          </p>
          <p className="mb-3">
            The Python Solver is the same solver written for Python, using the NumPy and SciPy libraries. It runs on your
            computer, uses all of its memory and cores, and gives the same answers as the browser solver (units and
            complex numbers included). Results with more than 10,000 values stay on your computer and the page shows a
            summary of them.
          </p>
          <p className="mb-10">
            You do not have to switch anything on in a document. When the Python Solver is running, Engentic finds it when
            a document opens and uses it, and the <strong>Doc</strong> hexagon in the side menu gets a green outline. If
            it is not running, or you stop it, the browser solves the document as before.
          </p>

          <h2 className="text-2xl font-semibold text-gray-900 mb-3">Two ways to get it</h2>

          <div className="border border-gray-200 rounded-xl p-6 mb-6">
            <h3 className="text-xl font-semibold text-gray-900 mb-2">1. Download it</h3>
            <p className="mb-4">Nothing to install except Python and two libraries. Works on any computer with Python 3.9 or newer.</p>
            <a
              href="/engentic-solver.zip"
              download
              className="inline-block bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg px-5 py-2.5 mb-5"
            >
              Download engentic-solver.zip
            </a>
            <ol className="list-decimal pl-6 space-y-3">
              <li>
                Install Python 3.9 or newer from <a className="text-blue-600 underline" href="https://www.python.org/downloads/" target="_blank" rel="noreferrer">python.org</a> if
                you do not have it.
              </li>
              <li>
                Install the two libraries it needs, once:
                <Code>python3 -m pip install numpy scipy</Code>
              </li>
              <li>Unzip the download. You get a folder called <code>engentic-solver</code>.</li>
              <li>
                Open a terminal in that folder and run:
                <Code>python3 start.py</Code>
                If your computer does not know <code>python3</code>, use <code>python</code> instead.
              </li>
              <li>Leave that window open while you work. Close it, or press Ctrl+C, to stop the solver.</li>
            </ol>
          </div>

          <div className="border border-gray-200 rounded-xl p-6 mb-10">
            <h3 className="text-xl font-semibold text-gray-900 mb-2">2. Install it</h3>
            <p className="mb-3">
              Install it like any other Python package, then start it with one command:
            </p>
            <Code>{"python3 -m pip install engentic-solver\nengentic-solver"}</Code>
            <p>
              The instructions are on the package&apos;s page:{" "}
              <a className="text-blue-600 underline" href={PYPI_URL} target="_blank" rel="noreferrer">
                engentic-solver on PyPI
              </a>
              .
            </p>
          </div>

          <h2 className="text-2xl font-semibold text-gray-900 mb-3">What you will see</h2>
          <p className="mb-3">The terminal shows what the solver is doing:</p>
          <Code>{`Engentic solver 0.1.0 is running on 127.0.0.1:8765.
Page opened: /document/abc123   [https://engentic.tech]
Ready.
Solver ... L = 4 m
Solver ... F = 40 kN
Solver ... M = F * L`}</Code>
          <p className="mb-10">
            To see or change which solver a document uses, open <strong>Doc &gt; Properties</strong> and look at{" "}
            <strong>Equation Solver</strong>: <em>Automatic</em> (the default) uses the Python Solver when it is running,{" "}
            <em>Python on Your Computer</em> always asks for it and says so when it is not running, and{" "}
            <em>JavaScript in Browser</em> never uses it. This choice is kept for your browser session and is not saved with
            the document.
          </p>

          <h2 className="text-2xl font-semibold text-gray-900 mb-3">Safe to run</h2>
          <ul className="list-disc pl-6 space-y-2 mb-10">
            <li>It only listens on your own computer (127.0.0.1). Nothing outside your computer can reach it.</li>
            <li>It answers only pages of engentic.tech, and only with a token that page is given when it connects.</li>
            <li>It reads your equations with its own parser and never runs them as code. It does not read or write your files.</li>
            <li>It keeps results in memory only. Stop it and they are gone.</li>
          </ul>

          <h2 className="text-2xl font-semibold text-gray-900 mb-3">What still runs in the browser</h2>
          <p>
            Solve blocks, imported functions, CAD values, datasets, and for, while and if/else blocks are still solved by
            the browser solver, even when the Python Solver is running. A function the Python Solver does not have yet is
            also handed to the browser for that change, so you never get a wrong answer.
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}
