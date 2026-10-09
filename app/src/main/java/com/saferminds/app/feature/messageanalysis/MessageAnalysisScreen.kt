package com.saferminds.app.feature.messageanalysis

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.saferminds.app.core.designsystem.Alert
import com.saferminds.app.core.designsystem.Aqua
import com.saferminds.app.core.designsystem.DeepBlue
import com.saferminds.app.core.designsystem.MutedInk
import com.saferminds.app.core.designsystem.Navy
import com.saferminds.app.core.designsystem.PaleCyan
import com.saferminds.app.domain.analysis.AnalysisRiskLevel
import com.saferminds.app.domain.analysis.MessageAnalysisResult

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MessageAnalysisScreen(
    viewModel: MessageAnalysisViewModel,
    onBack: () -> Unit,
    onManagePermission: () -> Unit,
    onRequestSupport: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Message analysis", color = Color.White, fontWeight = FontWeight.Bold) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.Default.Close, "Back", tint = Color.White) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Navy)
            )
        },
        containerColor = Color(0xFFF5FBFC)
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            PrivacyBanner()
            when (state.permission) {
                AnalysisPermissionState.Loading -> Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                AnalysisPermissionState.NotGranted -> PermissionRequiredCard(onManagePermission)
                AnalysisPermissionState.Granted -> {
                    LiveControlCard(state.isLiveScanning, onStart = viewModel::startLiveScanning, onStop = viewModel::stopLiveScanning)
                    DemoMessageCard(
                        isAnalyzing = state.isAnalyzing,
                        onSubmit = viewModel::submitDemoMessage
                    )
                    state.latest?.let { AnalysisResultCard(it, onRequestSupport) } ?: EmptyAnalysisCard()
                }
            }
            state.error?.let { ErrorCard(it) }
        }
    }
}

@Composable
private fun DemoMessageCard(isAnalyzing: Boolean, onSubmit: (String) -> Unit) {
    var message by remember { mutableStateOf("") }
    Card(colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Live test message", color = Navy, fontWeight = FontWeight.Bold)
            Text("This simulates a newly approved message. Replace the source with an explicit-consent SMS or backend stream in production.", color = MutedInk, fontSize = 12.sp)
            OutlinedTextField(
                value = message,
                onValueChange = { message = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Message text") },
                minLines = 2
            )
            Button(
                onClick = { onSubmit(message); message = "" },
                enabled = message.isNotBlank() && !isAnalyzing,
                modifier = Modifier.fillMaxWidth()
            ) {
                if (isAnalyzing) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = Color.White
                    )
                    Spacer(Modifier.width(8.dp))
                }
                Text(if (isAnalyzing) "Analyzing…" else "Analyze new message")
            }
        }
    }
}

@Composable
private fun PrivacyBanner() {
    Card(colors = CardDefaults.cardColors(containerColor = PaleCyan), shape = RoundedCornerShape(18.dp)) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.Top) {
            Icon(Icons.Default.Lock, null, tint = DeepBlue, modifier = Modifier.size(23.dp))
            Spacer(Modifier.width(10.dp))
            Column { Text("You are in control", color = Navy, fontWeight = FontWeight.Bold); Text("Analysis is optional, can be stopped at any time, and raw messages are not saved by this local demo.", color = MutedInk, fontSize = 12.sp) }
        }
    }
}

@Composable
private fun PermissionRequiredCard(onManagePermission: () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Icons.Default.Shield, null, tint = DeepBlue, modifier = Modifier.size(32.dp))
            Text("Message analysis is turned off", color = Navy, fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Text("Enable message analysis from onboarding or Permissions before starting a scan. The app will never scan without your explicit choice.", color = MutedInk)
            Button(onClick = onManagePermission, modifier = Modifier.fillMaxWidth()) {
                Text("Manage message permission")
            }
        }
    }
}

@Composable
private fun LiveControlCard(isScanning: Boolean, onStart: () -> Unit, onStop: () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(12.dp).clip(CircleShape).background(if (isScanning) Aqua else MutedInk))
                Spacer(Modifier.width(8.dp))
                Text(if (isScanning) "Live scanning is on" else "Live scanning is paused", color = Navy, fontWeight = FontWeight.Bold)
            }
            Text("New approved messages are analyzed after a short debounce so the app can avoid repeated requests while you type.", color = MutedInk, fontSize = 13.sp)
            if (isScanning) OutlinedButton(onClick = onStop, modifier = Modifier.fillMaxWidth()) { Text("Stop live scanning") }
            else Button(onClick = onStart, modifier = Modifier.fillMaxWidth()) { Text("Start live scanning") }
        }
    }
}

@Composable
private fun EmptyAnalysisCard() {
    Card(colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Default.Psychology, null, tint = DeepBlue, modifier = Modifier.size(38.dp))
            Spacer(Modifier.height(8.dp))
            Text("No analysis yet", color = Navy, fontWeight = FontWeight.Bold)
            Text("Start live scanning to see a supportive summary here.", color = MutedInk, fontSize = 13.sp)
        }
    }
}

@Composable
private fun AnalysisResultCard(result: MessageAnalysisResult, onRequestSupport: () -> Unit) {
    val isImmediate = result.riskLevel == AnalysisRiskLevel.Immediate
    val accent = if (isImmediate) Alert else DeepBlue
    Card(colors = CardDefaults.cardColors(containerColor = if (isImmediate) Color(0xFFFFF0F2) else Color.White), shape = RoundedCornerShape(20.dp)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (isImmediate) Icons.Default.Warning else Icons.Default.CheckCircle, null, tint = accent, modifier = Modifier.size(26.dp))
                Spacer(Modifier.width(10.dp))
                Text("Latest supportive signal", color = Navy, fontWeight = FontWeight.Bold)
            }
            Text(result.summary, color = InkColor, fontSize = 15.sp)
            Text("Risk level: ${result.riskLevel.name.lowercase()}  •  Confidence: ${result.confidence.name.lowercase()}", color = accent, fontWeight = FontWeight.Bold, fontSize = 13.sp)
            if (result.detectedPatterns.isNotEmpty()) Text("Patterns: ${result.detectedPatterns.joinToString()}", color = MutedInk, fontSize = 13.sp)
            Text("Analyzed ${result.analyzedMessageCount} approved message(s). This is not a diagnosis.", color = MutedInk, fontSize = 12.sp)
            if (isImmediate) Button(onClick = onRequestSupport, colors = ButtonDefaults.buttonColors(containerColor = Alert), modifier = Modifier.fillMaxWidth()) { Text("Get immediate human support") }
        }
    }
}

@Composable
private fun ErrorCard(message: String) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF0F2)), shape = RoundedCornerShape(16.dp)) {
        Text(message, color = Alert, modifier = Modifier.padding(14.dp), fontSize = 13.sp)
    }
}

private val InkColor = Color(0xFF183248)
