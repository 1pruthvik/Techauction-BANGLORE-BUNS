import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AlertsService } from './alerts.service';
import { AlertTestDto } from '../dto';

@ApiTags('alerts')
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get('config')
  @ApiOperation({ summary: 'Whether a Power Automate webhook is configured' })
  config() {
    return { configured: this.alerts.configured, channel: 'power-automate', card: 'adaptive' };
  }

  @Post('test')
  @ApiOperation({ summary: 'Send a test Adaptive Card to the Power Automate flow' })
  test(@Body() dto: AlertTestDto) {
    return this.alerts.test(dto.message);
  }
}
