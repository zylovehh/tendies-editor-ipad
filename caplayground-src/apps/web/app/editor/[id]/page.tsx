export function generateStaticParams(){ return [{id:'demo'}]; }
export const dynamic = 'force-static';
import EditorClient from './EditorClient';
export default function Page(){ return <EditorClient />; }
