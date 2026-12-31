export default function PythonSolver() {
  return (
    <section className="bg-white py-16">
      <div className="container mx-auto px-6 max-w-3xl text-center">
        <h2 className="text-3xl font-semibold text-gray-900 mb-4">
          Solve large problems on <span className="text-blue-600">your own computer</span>
        </h2>
        <p className="text-gray-600 text-lg mb-8">
          The Python Solver is a small program that runs on your computer and solves your documents there, using NumPy
          and SciPy. Large datasets, big matrices and long vectors no longer slow down your browser, and your documents
          give the same answers.
        </p>
        <a
          href="/python-solver"
          className="inline-block rounded-full bg-blue-600 hover:bg-blue-500 transition-colors px-8 py-3 text-white font-semibold"
        >
          Get the Python Solver
        </a>
      </div>
    </section>
  );
}
