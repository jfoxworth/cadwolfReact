const explore = [
  { label: "Examples", href: "/workspace/Examples/" },
  { label: "Homework", href: "/workspace/Homework" },
  { label: "Projects", href: "/workspace/Projects" },
  { label: "Tutorials", href: "/Tutorials" },
];

const company = [
  { label: "About Us", href: "/about" },
  { label: "Terms", href: "/terms" },
  { label: "Privacy", href: "/privacy" },
];

const social = [
  { label: "Reddit", href: "https://www.reddit.com/r/CADWOLF/" },
  { label: "Facebook", href: "https://www.facebook.com/cadwolfplatform/" },
  { label: "Twitter", href: "https://twitter.com/CADWOLFPlatform" },
  { label: "YouTube", href: "https://www.youtube.com/channel/UCQJZ2Wcg7LwIZvv_q21PhYQ" },
];

function Column({ title, items }: { title: string; items: { label: string; href: string }[] }) {
  return (
    <div>
      <h3 className="text-white text-sm font-semibold mb-4">{title}</h3>
      <ul className="flex flex-col gap-2.5 text-sm">
        {items.map(({ label, href }) => (
          <li key={label}>
            <a href={href} className="hover:text-white transition-colors">
              {label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Footer() {
  return (
    <footer className="bg-gray-900 text-gray-400">
      <div className="container mx-auto px-6 max-w-5xl py-14">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-10">
          <div className="col-span-2 md:col-span-1">
            <p className="text-white font-bold text-lg">ENGENTIC</p>
          </div>
          <Column title="Explore" items={explore} />
          <Column title="Company" items={company} />
          <Column title="Follow" items={social} />
        </div>
      </div>
      <div className="border-t border-gray-800">
        <div className="container mx-auto px-6 max-w-5xl py-6 text-sm">
          Copyrights © 2026 All Rights Reserved by ENGENTIC Inc.
        </div>
      </div>
    </footer>
  );
}
