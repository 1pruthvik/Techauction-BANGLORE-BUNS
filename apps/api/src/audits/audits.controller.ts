import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditsService } from './audits.service';
import { ProjectsService } from '../projects/projects.service';
import { AuditDto } from '../dto';

@ApiTags('audits')
@Controller('audits')
export class AuditsController {
  constructor(
    @Inject(AuditsService) private readonly audits: AuditsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  @Post('run')
  @ApiOperation({ summary: 'Audit a posted plan, optionally notifying Power Automate' })
  run(@Body() dto: AuditDto) {
    const goal = dto.goalPct ?? 95;
    return this.audits.run(dto.project, goal, dto.notify ?? false);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Audit a stored plan by id' })
  async byId(
    @Param('id') id: string,
    @Query('workspace') workspace = 'demo',
    @Query('goalPct') goalPct = '95',
    @Query('notify') notify = 'false',
  ) {
    const project = await this.projects.get(workspace, id);
    return this.audits.run(project, Number(goalPct), notify === 'true');
  }

  @Post('sweep')
  @ApiOperation({ summary: 'Audit every stored plan in a workspace (the scheduled Power Automate target)' })
  sweep(@Body() body: { workspace?: string; goalPct?: number; notify?: boolean }) {
    return this.audits.sweep(body.workspace ?? 'demo', body.goalPct ?? 95, body.notify ?? false);
  }
}
