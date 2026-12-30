/** On top of every page but the first one, in the language of the page (spec 09, section 3). */
export const PageTitle = ({ title, text }: { title: string; text: string }) => (
  <div className="mb-3.5 flex flex-wrap items-baseline gap-x-4">
    <h1 className="text-title-phone font-bold md:text-title">{title}</h1>
    <p className="text-muted">{text}</p>
  </div>
);
