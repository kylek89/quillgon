import { DirectorInput,DirectorOutput } from '@quillgon/core';
import { defineAgent } from '../define.js';
export const director = defineAgent({ name: 'director',task: 'direct',input: DirectorInput,output: DirectorOutput,
  maxTokens: 7500,render: input => JSON.stringify(input) });
