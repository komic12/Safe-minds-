plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.kapt")
}

android {
    namespace = "com.saferminds.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.saferminds.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 5
        versionName = "1.4"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    val releaseStoreFile = project.providers.gradleProperty("releaseStoreFile").orNull
    val releaseStorePassword = project.providers.gradleProperty("releaseStorePassword").orNull
    val releaseKeyAlias = project.providers.gradleProperty("releaseKeyAlias").orNull
    val releaseKeyPassword = project.providers.gradleProperty("releaseKeyPassword").orNull
    val hasReleaseSigning = listOf(
        releaseStoreFile,
        releaseStorePassword,
        releaseKeyAlias,
        releaseKeyPassword
    ).all { it != null }
    signingConfigs {
        create("release") {
            if (
                releaseStoreFile != null &&
                releaseStorePassword != null &&
                releaseKeyAlias != null &&
                releaseKeyPassword != null
            ) {
                storeFile = file(releaseStoreFile)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    val firebaseApiKey = project.providers.gradleProperty("firebaseApiKey").orElse("").get()
    val firebaseApplicationId = project.providers.gradleProperty("firebaseApplicationId").orElse("").get()
    val firebaseProjectId = project.providers.gradleProperty("firebaseProjectId").orElse("").get()
    val firebaseProjectNumber = project.providers.gradleProperty("firebaseProjectNumber").orElse("").get()
    buildTypes {
        getByName("debug") {
            buildConfigField("String", "FIREBASE_API_KEY", "\"$firebaseApiKey\"")
            buildConfigField("String", "FIREBASE_APPLICATION_ID", "\"$firebaseApplicationId\"")
            buildConfigField("String", "FIREBASE_PROJECT_ID", "\"$firebaseProjectId\"")
            buildConfigField("String", "FIREBASE_PROJECT_NUMBER", "\"$firebaseProjectNumber\"")
        }
        getByName("release") {
            isMinifyEnabled = true
            signingConfig = if (hasReleaseSigning) signingConfigs.getByName("release") else null
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            buildConfigField("String", "FIREBASE_API_KEY", "\"$firebaseApiKey\"")
            buildConfigField("String", "FIREBASE_APPLICATION_ID", "\"$firebaseApplicationId\"")
            buildConfigField("String", "FIREBASE_PROJECT_ID", "\"$firebaseProjectId\"")
            buildConfigField("String", "FIREBASE_PROJECT_NUMBER", "\"$firebaseProjectNumber\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.10.01")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.6")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.6")
    implementation("androidx.navigation:navigation-compose:2.8.3")
    implementation("androidx.room:room-runtime:2.7.2")
    implementation("androidx.room:room-ktx:2.7.2")
    kapt("androidx.room:room-compiler:2.7.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.retrofit2:retrofit:2.11.0")
    implementation("com.squareup.retrofit2:converter-gson:2.11.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("com.google.firebase:firebase-firestore")
    implementation("com.google.firebase:firebase-messaging")
    implementation("com.google.firebase:firebase-appcheck-playintegrity")
    debugImplementation("com.google.firebase:firebase-appcheck-debug")
    implementation("com.google.firebase:firebase-ai:18.0.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.9.0")
    implementation("com.tom-roush:pdfbox-android:2.0.27.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    debugImplementation("androidx.compose.ui:ui-tooling")
    testImplementation("junit:junit:4.13.2")
}
