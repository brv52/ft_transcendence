import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Markdown } from '@/components/Markdown';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useChallenge, useChallenges } from '@/lib/queries';
import { AttackboxPanel } from './AttackboxPanel';
import { FileList } from './FileList';
import { FlagForm } from './FlagForm';
import { FlagProgress } from './FlagProgress';
import { HintList } from './HintList';
import { InstancePanel } from './InstancePanel';
import { LabTopology } from './LabTopology';
import { DIFFICULTY_CLASS, DIFFICULTY_LABEL, pts } from './meta';
import { SolvesList } from './SolvesList';

/** `/challenges/:slug`, shown as a modal over the board; closing keeps the board's filters. */
export function ChallengeDialog() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { search } = useLocation();
  const { me, hasRole } = useAuth();
  const list = useChallenges();
  const id = list.data?.find((c) => c.slug === slug)?.id;
  const q = useChallenge(id);
  const [tab, setTab] = useState('challenge');
  const close = () => navigate({ pathname: '/challenges', search });

  const inTeam = !!me?.team;
  const isAdmin = hasRole('ADMIN');
  const c = q.data;

  let content: React.ReactNode;
  if (list.isPending || (id && q.isPending)) {
    content = (
      <>
        <DialogTitle className="sr-only">Loading challenge</DialogTitle>
        <Spinner label="Loading challenge" />
      </>
    );
  } else if (list.isError || q.isError) {
    content = (
      <>
        <DialogTitle>Could not load the challenge</DialogTitle>
        <p className="text-sm text-danger">{errorMessage(list.error ?? q.error)}</p>
      </>
    );
  } else if (!c) {
    content = (
      <>
        <DialogTitle>Challenge not found</DialogTitle>
        <p className="text-sm text-muted-fg">It may have been unpublished.</p>
      </>
    );
  } else {
    content = (
      <>
        <div className="space-y-2">
          <DialogTitle>{c.title}</DialogTitle>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge
              style={{ borderColor: c.category.color, color: c.category.color }}
              variant="outline"
            >
              {c.category.name}
            </Badge>
            <span className={DIFFICULTY_CLASS[c.difficulty]}>{DIFFICULTY_LABEL[c.difficulty]}</span>
            <span className="font-mono font-semibold">{pts(c.value)}</span>
            <span className="text-muted-fg">
              {c.solves} {c.solves === 1 ? 'solve' : 'solves'}
            </span>
            {c.author && <span className="text-muted-fg">by {c.author}</span>}
            {c.completedByMyTeam && (
              <Badge variant="primary">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Solved
              </Badge>
            )}
          </div>
        </div>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="challenge">Challenge</TabsTrigger>
            <TabsTrigger value="solves">Solves ({c.solves})</TabsTrigger>
          </TabsList>
          <TabsContent value="challenge" className="mt-4 space-y-5">
            <Markdown>{c.description}</Markdown>
            <FileList files={c.files} />
            <FlagProgress flags={c.flags} />
            <LabTopology deploy={c.deploy} />
            {c.deploy.kind !== 'NONE' && <InstancePanel challengeId={c.id} inTeam={inTeam} />}
            {c.deploy.attackbox && <AttackboxPanel inTeam={inTeam} />}
            <HintList challengeId={c.id} hints={c.hints} canUnlock={inTeam} />
            {c.completedByMyTeam && !isAdmin ? (
              <p className="flex items-center gap-2 rounded-md border border-primary/40 bg-primary/10 p-3 text-sm text-primary">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Your team captured every flag.
              </p>
            ) : inTeam || isAdmin ? (
              <FlagForm
                challengeId={c.id}
                flagFormat={c.flagFormat}
                multiFlag={c.flags.length > 1}
              />
            ) : (
              <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                <Link to="/team" className="font-medium text-warning underline">
                  Join or create a team
                </Link>{' '}
                to submit flags.
              </p>
            )}
          </TabsContent>
          <TabsContent value="solves" className="mt-4">
            <SolvesList challengeId={c.id} active={tab === 'solves'} />
          </TabsContent>
        </Tabs>
      </>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>{content}</DialogContent>
    </Dialog>
  );
}
