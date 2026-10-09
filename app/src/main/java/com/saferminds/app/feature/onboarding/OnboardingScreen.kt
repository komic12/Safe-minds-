package com.saferminds.app.feature.onboarding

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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.saferminds.app.core.designsystem.Aqua
import com.saferminds.app.core.designsystem.CardBlue
import com.saferminds.app.core.designsystem.Cyan
import com.saferminds.app.core.designsystem.DeepBlue
import com.saferminds.app.core.designsystem.Navy
import com.saferminds.app.core.designsystem.PaleCyan
import com.saferminds.app.core.designsystem.SaferMindsTheme

@Composable
fun OnboardingScreen(viewModel: OnboardingViewModel, onFinished: () -> Unit) {
    val state by viewModel.uiState.collectAsState()
    LaunchedEffect(state.step) {
        if (state.step == OnboardingStep.Complete) onFinished()
    }
    when (state.step) {
        OnboardingStep.Welcome -> WelcomeScreen(
            onGetStarted = { viewModel.onEvent(OnboardingEvent.GetStarted) },
            onSignIn = { viewModel.onEvent(OnboardingEvent.OpenSignIn) }
        )
        OnboardingStep.Register -> RegisterScreen(
            state = state,
            onEvent = viewModel::onEvent
        )
        OnboardingStep.SignIn -> SignInScreen(
            state = state,
            onSignIn = { viewModel.onEvent(OnboardingEvent.SignIn) },
            onCreateAccount = { viewModel.onEvent(OnboardingEvent.GetStarted) },
            onEmailChanged = { viewModel.onEvent(OnboardingEvent.EmailChanged(it)) },
            onPasswordChanged = { viewModel.onEvent(OnboardingEvent.PasswordChanged(it)) }
        )
        OnboardingStep.Consent -> ConsentScreen(
            state = state,
            onAccept = { viewModel.onEvent(OnboardingEvent.AcceptConsent) },
            onDecline = { viewModel.onEvent(OnboardingEvent.DeclineConsent) }
        )
        OnboardingStep.Complete -> Unit
    }
}

@Composable
private fun WelcomeScreen(onGetStarted: () -> Unit, onSignIn: () -> Unit) {
    Scaffold(containerColor = Navy) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .background(Brush.verticalGradient(listOf(Navy, DeepBlue, Color(0xFF0B7E91))) )
        ) {
            Column(
                modifier = Modifier.fillMaxSize().padding(24.dp),
                verticalArrangement = Arrangement.SpaceBetween
            ) {
                Column {
                    Spacer(Modifier.height(32.dp))
                    BrandMark(light = true)
                    Spacer(Modifier.height(24.dp))
                    Text("safer minds", color = Color.White, fontSize = 34.sp, fontWeight = FontWeight.Bold)
                    Text("Student Mental Well-being Support System", color = Cyan, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(14.dp))
                    Text("Detect early. Support better. Build healthier futures.", color = Color.White.copy(alpha = .82f), fontSize = 16.sp)
                }
                Column {
                    WelcomeBenefit(Icons.Default.Shield, "Private and secure")
                    WelcomeBenefit(Icons.Default.Psychology, "AI-powered, human-centered")
                    WelcomeBenefit(Icons.Default.Favorite, "Support for healthier campus life")
                    Spacer(Modifier.height(28.dp))
                    Button(
                        onClick = onGetStarted,
                        modifier = Modifier.fillMaxWidth().height(56.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = Cyan, contentColor = Navy)
                    ) { Text("Get started", fontWeight = FontWeight.Bold) }
                    TextButton(onClick = onSignIn, modifier = Modifier.fillMaxWidth()) {
                        Text("Already have an account? Sign in", color = Color.White)
                    }
                }
            }
        }
    }
}

@Composable
private fun WelcomeBenefit(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 7.dp)) {
        Icon(icon, null, tint = Cyan, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(12.dp))
        Text(text, color = Color.White.copy(alpha = .92f), fontSize = 15.sp)
    }
}

@Composable
private fun RegisterScreen(state: OnboardingUiState, onEvent: (OnboardingEvent) -> Unit) {
    Scaffold(containerColor = Color(0xFFF5FBFC)) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            BrandMark()
            Spacer(Modifier.height(10.dp))
            Text("Create your account", style = androidx.compose.material3.MaterialTheme.typography.headlineMedium, color = Navy)
            Text("Create an account to connect with other registered Safer Minds members.", color = Color(0xFF668092))
            OutlinedTextField(state.fullName, { onEvent(OnboardingEvent.FullNameChanged(it)) }, label = { Text("Full name") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(state.studentId, { onEvent(OnboardingEvent.StudentIdChanged(it)) }, label = { Text("Student ID (optional)") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(state.email, { onEvent(OnboardingEvent.EmailChanged(it)) }, label = { Text("Email address") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(state.password, { onEvent(OnboardingEvent.PasswordChanged(it)) }, label = { Text("Password") }, modifier = Modifier.fillMaxWidth(), singleLine = true, visualTransformation = PasswordVisualTransformation())
            state.error?.let { Text(it, color = Color(0xFFE94B5F), fontSize = 13.sp) }
            Spacer(Modifier.height(6.dp))
            Button(
                onClick = { onEvent(OnboardingEvent.CreateAccount) },
                enabled = !state.isSubmitting,
                modifier = Modifier.fillMaxWidth().height(54.dp)
            ) { Text(if (state.isSubmitting) "Creating account..." else "Create account") }
            Text("By continuing, you agree to review our privacy choices before using wellbeing analysis.", color = Color(0xFF668092), fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun SignInScreen(
    state: OnboardingUiState,
    onSignIn: () -> Unit,
    onCreateAccount: () -> Unit,
    onEmailChanged: (String) -> Unit,
    onPasswordChanged: (String) -> Unit
) {
    Scaffold(containerColor = Color(0xFFF5FBFC)) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            BrandMark()
            Spacer(Modifier.height(10.dp))
            Text("Sign in", style = androidx.compose.material3.MaterialTheme.typography.headlineMedium, color = Navy)
            Text("Sign in to find your invitations and chats.", color = Color(0xFF668092))
            OutlinedTextField(
                value = state.email,
                onValueChange = onEmailChanged,
                label = { Text("Email address") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true
            )
            OutlinedTextField(
                value = state.password,
                onValueChange = onPasswordChanged,
                label = { Text("Password") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                visualTransformation = PasswordVisualTransformation()
            )
            state.error?.let { Text(it, color = Color(0xFFE94B5F), fontSize = 13.sp) }
            Button(
                onClick = onSignIn,
                enabled = !state.isSubmitting,
                modifier = Modifier.fillMaxWidth().height(54.dp)
            ) {
                Text(if (state.isSubmitting) "Signing in..." else "Sign in")
            }
            TextButton(onClick = onCreateAccount, modifier = Modifier.fillMaxWidth()) {
                Text("Create a new account")
            }
        }
    }
}

@Composable
private fun ConsentScreen(state: OnboardingUiState, onAccept: () -> Unit, onDecline: () -> Unit) {
    var showPrivacySummary by remember { mutableStateOf(false) }
    Scaffold(containerColor = Color(0xFFF5FBFC)) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            BrandMark()
            Text("Your privacy matters", style = androidx.compose.material3.MaterialTheme.typography.headlineMedium, color = Navy)
            Text("You stay in control of what is collected and how it is used.", color = Color(0xFF668092))
            PrivacyPoint(Icons.Default.Lock, "What we collect", "Your profile and, when you use chat, the messages you send.")
            PrivacyPoint(Icons.Default.Psychology, "Why we collect it", "To personalize resources and deliver conversations to the people you invite.")
            PrivacyPoint(Icons.Default.Shield, "Who can access it", "Only your invited chat participants and the services that operate the app.")
            PrivacyPoint(Icons.Default.CheckCircle, "Your control", "Message analysis is not included. You can manage optional Android permissions in Settings. Account deletion is not available in this build.")
            state.error?.let { Text(it, color = Color(0xFFE94B5F), fontSize = 13.sp) }
            Button(onClick = onAccept, modifier = Modifier.fillMaxWidth().height(54.dp)) { Text("Accept and continue") }
            OutlinedButton(onClick = onDecline, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text("Decline") }
            TextButton(
                onClick = { showPrivacySummary = true },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Read privacy summary", color = DeepBlue, textAlign = TextAlign.Center)
            }
        }
    }
    if (showPrivacySummary) {
        AlertDialog(
            onDismissRequest = { showPrivacySummary = false },
            title = { Text("Privacy summary") },
            text = {
                Text(
                    "Your account profile and chats are stored with Firebase. Chat messages are shared with members of the room. Only invite people you trust. Firebase operators may process data to provide the service. This app does not provide emergency monitoring. Check-in history stays in the app's local database. Safer Minds does not analyze your messages."
                )
            },
            confirmButton = {
                TextButton(onClick = { showPrivacySummary = false }) { Text("Close") }
            }
        )
    }
}

@Composable
private fun PrivacyPoint(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, body: String) {
    Row(verticalAlignment = Alignment.Top) {
        Icon(icon, null, tint = DeepBlue, modifier = Modifier.size(24.dp))
        Spacer(Modifier.width(12.dp))
        Column { Text(title, fontWeight = FontWeight.Bold, color = Navy); Text(body, color = Color(0xFF668092), fontSize = 13.sp) }
    }
}

@Composable
private fun BrandMark(light: Boolean = false) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(42.dp).clip(CircleShape).background(if (light) Cyan else DeepBlue), contentAlignment = Alignment.Center) {
            Icon(Icons.Default.Favorite, null, tint = if (light) Navy else Color.White, modifier = Modifier.size(25.dp))
        }
        Spacer(Modifier.width(10.dp))
        Text("safer minds", color = if (light) Color.White else Navy, fontWeight = FontWeight.Bold)
    }
}
