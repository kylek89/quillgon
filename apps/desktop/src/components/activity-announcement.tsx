import { useEffect,useState } from 'react';
import { subscribe } from '../lib/api';

export function ActivityAnnouncement({book}:{book:string|undefined}) {
  const [message,setMessage]=useState('');
  useEffect(()=>{
    const active=new Set<string>();
    return subscribe((type,job)=>{
      if(type!=='job' || job.book && job.book!==book) return;
      if(job.state==='running') {
        if(!active.has(job.id)) {active.add(job.id);setMessage(job.name+' started');}
      } else {
        active.delete(job.id);setMessage(job.name+(job.state==='done'?' completed':' '+job.state));
      }
    });
  },[book]);
  return <div role="status" aria-label="Book activity updates" aria-live="polite" aria-atomic="true" className="sr-only">{message}</div>;
}
